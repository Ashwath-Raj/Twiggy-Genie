import type { Tool } from '../mcp.ts'
import { orderedTasks } from './limits.ts'
import { cart, readOrder, changeInTx } from '../commerce.ts'
import { translate } from '../retrieval-ontology.ts'
import { search, item } from '../catalogue.ts'
import { effective } from '../policy.ts'
import { all, db, hash, one, random, run, tx } from '../db.ts'
import { fail } from '../schema.ts'
import { planningChat, planningDraftInput } from '../planning/planning-chat.ts'
import {
  accountRead,
  canonicalClause,
  correctedDiscoveryRead,
  correctedMenuRead,
  cartOrdinal,
  correctedPlanningRead,
  type AgentTask,
} from './agent-supervisor.ts'
import { generatePlanInTransaction, planWriteReceipt } from '../planning.ts'
import type { WriteOutcome } from '../persistence/mutation-receipts.ts'
import type { Reply } from '../agent.ts'

const lifetime = 24 * 60 * 60 * 1000

db.exec(`
  CREATE TABLE IF NOT EXISTS agent_requests(
    uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    id TEXT NOT NULL,
    session TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE,
    fingerprint TEXT NOT NULL,
    input TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('running','done','interrupted')),
    created INTEGER NOT NULL,
    reply TEXT,
    PRIMARY KEY(uid,id)
  );
  CREATE INDEX IF NOT EXISTS agent_request_expiry ON agent_requests(created);
  CREATE INDEX IF NOT EXISTS agent_request_session ON agent_requests(session);
  CREATE TABLE IF NOT EXISTS agent_request_tasks(
    uid INTEGER NOT NULL,
    request_id TEXT NOT NULL,
    id INTEGER NOT NULL,
    specialist TEXT NOT NULL,
    input TEXT NOT NULL,
    dependency INTEGER,
    status TEXT NOT NULL DEFAULT 'pending',
    outcome TEXT,
    PRIMARY KEY(uid,request_id,id),
    FOREIGN KEY(uid,request_id) REFERENCES agent_requests(uid,id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS agent_checkout_attempts(
    uid INTEGER NOT NULL, request_id TEXT NOT NULL, digest TEXT NOT NULL,
    PRIMARY KEY(uid,request_id),
    FOREIGN KEY(uid,request_id) REFERENCES agent_requests(uid,id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS agent_task_write_keys(
    uid INTEGER NOT NULL, request_id TEXT NOT NULL, task INTEGER NOT NULL, key TEXT NOT NULL,
    PRIMARY KEY(uid,request_id,task),
    FOREIGN KEY(uid,request_id,task) REFERENCES agent_request_tasks(uid,request_id,id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS agent_task_recovery_context(
    uid INTEGER NOT NULL, request_id TEXT NOT NULL, task INTEGER NOT NULL, policy TEXT NOT NULL,
    PRIMARY KEY(uid,request_id,task),
    FOREIGN KEY(uid,request_id,task) REFERENCES agent_request_tasks(uid,request_id,id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS agent_task_revisions(
    uid INTEGER NOT NULL, request_id TEXT NOT NULL, task INTEGER NOT NULL, revision INTEGER NOT NULL,
    previous TEXT NOT NULL, replacement TEXT NOT NULL, changed INTEGER NOT NULL,
    PRIMARY KEY(uid,request_id,task,revision),
    FOREIGN KEY(uid,request_id,task) REFERENCES agent_request_tasks(uid,request_id,id) ON DELETE CASCADE
  );
`)
type RequestRow = {
  session: string
  fingerprint: string
  input: string
  status: string
  reply: string | null
}

export function pruneAgentRequests() {
  run("DELETE FROM agent_requests WHERE created<? AND status!='running'", Date.now() - lifetime)
}

export function claimAgentRequest(
  uid: number,
  session: string,
  id: string,
  input: string,
  action?: string,
) {
  const fingerprint = hash(JSON.stringify([input, action]))
  return tx(() => {
    const row = one<RequestRow>('SELECT * FROM agent_requests WHERE uid=? AND id=?', uid, id)
    if (row) {
      if (row.session !== session || row.fingerprint !== fingerprint)
        fail(
          'REQUEST_CONFLICT',
          'This request ID already belongs to a different message or session.',
          409,
        )
      return row
    }
    const count = one<{ n: number }>(
      'SELECT COUNT(*) n FROM agent_requests WHERE uid=? AND created>=?',
      uid,
      Date.now() - lifetime,
    )
    if (count && count.n >= 1000) fail('REQUEST_LIMIT', 'The daily request limit was reached.', 429)
    run(
      "INSERT INTO agent_requests VALUES(?,?,?,?,?,'running',?,NULL)",
      uid,
      id,
      session,
      fingerprint,
      input,
      Date.now(),
    )
  })
}

export function createRequestTasks(uid: number, id: string, tasks: AgentTask[]) {
  if (!orderedTasks(tasks)) fail('LOOP', 'Task dependency is cyclic or unavailable.')
  tx(() => {
    for (const task of tasks) {
      run(
        'INSERT INTO agent_request_tasks(uid,request_id,id,specialist,input,dependency) VALUES(?,?,?,?,?,?)',
        uid,
        id,
        task.id,
        task.specialist,
        task.text,
        task.dependsOn ?? null,
      )
      if (task.specialist === 'planning-write')
        run('INSERT INTO agent_task_write_keys VALUES(?,?,?,?)', uid, id, task.id, random())
    }
  })
}

const recoveryPolicy = (uid: number) => hash(JSON.stringify(effective(uid)))

export function recordAgentRecoveryPolicy(uid: number, id: string) {
  run(
    `INSERT OR IGNORE INTO agent_task_recovery_context
     SELECT uid,request_id,id,? FROM agent_request_tasks WHERE uid=? AND request_id=?`,
    recoveryPolicy(uid),
    uid,
    id,
  )
}

export function agentTaskWriteKey(uid: number, id: string, task: number) {
  return one<{ key: string }>(
    'SELECT key FROM agent_task_write_keys WHERE uid=? AND request_id=? AND task=?',
    uid,
    id,
    task,
  )?.key
}

export function retryableRead(tool: Tool) {
  return ['search_restaurants', 'get_menu', 'view_cart', 'track_order'].includes(tool)
}

// Record the dispatched operation before a transport failure can obscure it.
// Once a write starts, a later lookup must never reclassify the task as a read.
// Successful tasks replace this in-flight marker with their normal result.
export function recordRequestTool(uid: number, request: string, task: number, tool: Tool) {
  run(
    `UPDATE agent_request_tasks SET outcome=?
     WHERE uid=? AND request_id=? AND id=? AND status='running'
       AND (outcome IS NULL OR json_extract(outcome,'$.readOnly')=1)`,
    JSON.stringify({ tool, readOnly: retryableRead(tool) }),
    uid,
    request,
    task,
  )
}

export function recordRequestTask(
  uid: number,
  request: string,
  task: number,
  status: string,
  reply?: Reply,
  prepared?: string,
) {
  run(
    'UPDATE agent_request_tasks SET status=?,outcome=? WHERE uid=? AND request_id=? AND id=?',
    status,
    reply
      ? JSON.stringify({
          kind: reply.kind,
          text: reply.text,
          trace: reply.trace,
          planningTab: reply.planningTab,
          prepared,
          choices:
            reply.kind === 'results'
              ? reply.dishes
                  ?.slice(0, 4)
                  .map(({ id, name, restaurant, price }) => ({ id, name, restaurant, price }))
              : undefined,
        })
      : null,
    uid,
    request,
    task,
  )
}

export function finishAgentRequest(uid: number, id: string, reply: Reply) {
  const receipt = reply.kind === 'order' ? reply.order : undefined
  const snapshot = {
    kind: receipt ? reply.kind : 'results',
    text: receipt
      ? 'This request already completed. The saved receipt is shown below.'
      : 'This request already completed. Check the current cart or chat before continuing.',
    order: receipt,
    intent: 'request-recovery',
    trace: [],
    model: reply.model,
    tokens: null,
    flow_id: reply.flow_id,
    tasks: reply.tasks,
  } satisfies Reply
  run(
    "UPDATE agent_requests SET status='done',reply=? WHERE uid=? AND id=?",
    JSON.stringify(snapshot),
    uid,
    id,
  )
}

// Bind the request only while its owner and session still have this live preview.
export function rememberCheckout(uid: number, session: string, id: string, confirmation: string) {
  const digest = hash(confirmation)
  const bound = run(
    `INSERT INTO agent_checkout_attempts
    SELECT r.uid,r.id,c.hash FROM agent_requests r JOIN confirmations c ON c.uid=r.uid AND c.session=r.session
    WHERE r.uid=? AND r.session=? AND r.id=? AND r.status='running' AND c.hash=? AND c.expires>?`,
    uid,
    session,
    id,
    digest,
    Date.now(),
  )
  if (!bound.changes)
    fail('INVALID_CONFIRMATION', 'This preview is no longer active. Request a fresh one.')
}

function reconcileCheckout(uid: number, id: string) {
  const match = one<{ oid: string }>(
    `SELECT o.id oid FROM agent_checkout_attempts a
    JOIN orders o ON o.uid=a.uid AND o.confirmation=a.digest
    JOIN agent_requests r ON r.uid=a.uid AND r.id=a.request_id
    WHERE a.uid=? AND a.request_id=? AND r.status='interrupted'`,
    uid,
    id,
  )
  if (!match) return
  const order = readOrder(uid, match.oid)
  const reply: Reply = {
    kind: 'order',
    text: 'Recovered your simulated order. No new order was placed.',
    order,
    trace: [],
    model: 'local',
    tokens: null,
    intent: 'request-recovery',
  }
  recordRequestTask(uid, id, 1, 'order', reply)
  finishAgentRequest(uid, id, reply)
}

export function interruptAgentRequest(uid: number, id: string) {
  run(
    "UPDATE agent_requests SET status='interrupted' WHERE uid=? AND id=? AND status='running'",
    uid,
    id,
  )
}

export function recoverInterruptedAgentRequests() {
  tx(() => {
    run("UPDATE agent_requests SET status='interrupted' WHERE status='running'")
    for (const row of all<{
      uid: number
      request_id: string
    }>(`SELECT a.uid,a.request_id FROM agent_checkout_attempts a
      JOIN agent_requests r ON r.uid=a.uid AND r.id=a.request_id WHERE r.status='interrupted'`))
      reconcileCheckout(row.uid, row.request_id)
    const requests = all<{ uid: number; id: string; session: string }>(
      `SELECT a.uid,a.id,a.session FROM agent_requests a
       JOIN sessions s ON s.hash=a.session AND s.uid=a.uid AND s.expires>?
       WHERE a.status='interrupted' AND EXISTS (
         SELECT 1 FROM agent_request_tasks t WHERE t.uid=a.uid AND t.request_id=a.id
         AND t.specialist IN ('planning-read','planning-write') AND t.status IN ('pending','running')
       ) ORDER BY a.created DESC LIMIT 50`,
      Date.now(),
    )
    for (const request of requests) reconcileTasksInTx(request.uid, request.id)
  })
}

function reconcileTasksInTx(uid: number, id: string) {
  const writes = all<{ task: number; key: string }>(
    `SELECT k.task,k.key FROM agent_task_write_keys k JOIN agent_request_tasks t
      ON t.uid=k.uid AND t.request_id=k.request_id AND t.id=k.task
      WHERE k.uid=? AND k.request_id=? AND t.status='running'`,
    uid,
    id,
  )
  for (const entry of writes) {
    const receipt = planWriteReceipt(uid, entry.key)
    if (receipt)
      recordRequestTask(uid, id, entry.task, 'recovered', {
        kind: 'results',
        text:
          'The meal plan “' +
          receipt.name +
          '” was saved before the connection was interrupted. Open Meal plans to review it.',
        planningTab: 'Meal plans',
        intent: 'planning-recovery',
        model: 'local',
        tokens: null,
        trace: [],
      })
  }
  resumePlanningReadsInTx(uid, id)
}

function resumePlanningReadsInTx(uid: number, id: string) {
  const tasks = all<{ id: number; input: string; dependency: number | null }>(
    `SELECT id,input,dependency FROM agent_request_tasks WHERE uid=? AND request_id=?
     AND specialist='planning-read' AND status IN ('pending','running') ORDER BY id`,
    uid,
    id,
  )
  for (const task of tasks) {
    const prerequisite =
      task.dependency === null
        ? undefined
        : one<{ status: string }>(
            'SELECT status FROM agent_request_tasks WHERE uid=? AND request_id=? AND id=?',
            uid,
            id,
            task.dependency,
          )
    if (
      task.dependency !== null &&
      prerequisite?.status !== 'results' &&
      prerequisite?.status !== 'recovered'
    )
      continue
    try {
      const answer = planningChat(uid, task.input, false)
      if (answer?.kind === 'results')
        recordRequestTask(uid, id, task.id, 'recovered', {
          ...answer,
          model: 'local',
          intent: 'planning-recovery',
          tokens: null,
          trace: [],
        })
    } catch {
      // Keep the read eligible for a later attempt. A failed recovery never advances dependents.
    }
  }
}

export function resumeAgentReads(uid: number, session: string, id: string) {
  return tx(() => {
    const before = agentRequestProgress(uid, session, id)
    if (before.status !== 'interrupted') return before
    reconcileCheckout(uid, id)
    if (agentRequestProgress(uid, session, id).status === 'done')
      return agentRequestProgress(uid, session, id)
    reconcileTasksInTx(uid, id)
    for (const task of agentRequestProgress(uid, session, id).tasks) {
      if (task.specialist !== 'conversation' || task.status !== 'pending' || !task.revision)
        continue
      const dependency =
        task.dependency === null
          ? undefined
          : agentRequestProgress(uid, session, id).tasks.find((item) => item.id === task.dependency)
      if (task.dependency !== null && !['results', 'recovered'].includes(dependency?.status ?? ''))
        continue
      const recorded = one<{ policy: string }>(
        'SELECT policy FROM agent_task_recovery_context WHERE uid=? AND request_id=? AND task=?',
        uid,
        id,
        task.id,
      )
      if (recorded?.policy !== recoveryPolicy(uid))
        fail(
          'STALE_POLICY',
          'The original restrictions could not be confirmed. Start a fresh request.',
        )
      const view = accountRead(task.input)
      if (view) {
        const hindi = /[\u0900-\u097f]/u.test(task.input)
        let text: string
        if (view === 'cart') {
          const current = cart(uid)
          text =
            (hindi ? 'कार्ट' : 'Current cart') +
            ' · ₹' +
            current.total +
            ' · ' +
            (current.items
              .map((i) => i.quantity + ' × ' + i.name + (i.blocked ? ' (' + i.blocked + ')' : ''))
              .join(', ') || (hindi ? 'खाली' : 'Empty'))
        } else {
          const orders = all<{ status: string; created: number }>(
            'SELECT status,created FROM orders WHERE uid=? ORDER BY created DESC,rowid DESC LIMIT ?',
            uid,
            view === 'latest' ? 1 : 10,
          )
          text =
            (hindi ? 'सिम्युलेटेड ऑर्डर' : 'Recorded simulated orders') +
            ' · ' +
            (orders.map((o) => new Date(o.created).toISOString() + ' ' + o.status).join(', ') ||
              (hindi ? 'कोई ऑर्डर नहीं' : 'No orders'))
        }
        recordRequestTask(uid, id, task.id, 'recovered', {
          kind: 'results',
          text,
          intent: 'account-recovery',
          model: 'local',
          tokens: null,
          trace: [],
        })
        resumePlanningReadsInTx(uid, id)
        continue
      }
      const restaurant = correctedMenuRead(task.input)
      const query = correctedDiscoveryRead(task.input)
      if (!query && !restaurant) continue
      const raw =
        one<{ replacement: string }>(
          'SELECT replacement FROM agent_task_revisions WHERE uid=? AND request_id=? AND task=? AND revision=?',
          uid,
          id,
          task.id,
          task.revision,
        )?.replacement ?? task.input
      const hindi = /[\u0900-\u097f]/u.test(raw)
      const mixed = /\b(?:dikhao|dikhaiye|dhundo|khojo)\b/i.test(raw)
      const term = restaurant ?? translate(query!)
      if (!term || term.length > 100)
        fail('INVALID_CORRECTION', 'Enter a named dish or restaurant.', 400)
      const { dishes } = search(
        uid,
        restaurant
          ? { restaurant_id: restaurant, city: effective(uid).city, open_only: true, limit: 4 }
          : { query: term, limit: 4 },
      )
      // A recovered list must be the list used by the next ordinal selection.
      const later = one(
        `SELECT 1 FROM agent_requests a JOIN agent_requests b ON a.uid=b.uid
        WHERE b.uid=? AND b.id=? AND a.rowid>b.rowid`,
        uid,
        id,
      )
      const previous = one<{ state: string }>('SELECT state FROM dialogue WHERE uid=?', uid)
      const turns = previous ? JSON.parse(previous.state).turns : []
      const reply: Reply = {
        kind: dishes.length ? 'results' : 'clarify',
        text: dishes.length
          ? (hindi ? 'मिले विकल्प: ' : mixed ? 'Ye options mile: ' : 'Recovered discovery: ') +
            dishes.map((d) => d.name).join(', ') +
            '.'
          : hindi
            ? 'कोई विकल्प नहीं मिला। दूसरा नाम आज़माएँ।'
            : mixed
              ? 'Koi match nahi mila. Doosra naam try karein.'
              : 'No eligible matches for ' + term + '. Try another dish.',
        dishes,
        intent: 'discovery-recovery',
        model: 'local',
        tokens: null,
        trace: [],
      }
      if (later)
        reply.text +=
          ' These results are for reference only. Your newer conversation is still active.'
      else
        run(
          'INSERT OR REPLACE INTO dialogue VALUES(?,?)',
          uid,
          JSON.stringify({
            turns: [...turns.slice(-11), { input: raw, reply }],
            filters: {},
            choices: dishes,
          }),
        )
      recordRequestTask(uid, id, task.id, dishes.length ? 'recovered' : 'clarify', reply)
      resumePlanningReadsInTx(uid, id)
    }
    return agentRequestProgress(uid, session, id)
  })
}
export function resumePendingMealDraft(
  uid: number,
  session: string,
  id: string,
  taskId: number,
  revision = 0,
) {
  return tx(() => {
    const progress = agentRequestProgress(uid, session, id)
    const task = progress.tasks.find(({ id }) => id === taskId)
    if (progress.status !== 'interrupted' || task?.specialist !== 'planning-write')
      fail('STALE_TASK', 'This request has no interrupted meal draft to recover.')
    // Older clients can only approve an untouched draft. Keep the revision
    // comparison and the plan receipt inside the same transaction.
    if (task.revision !== revision)
      fail('STALE_TASK', 'This meal draft changed. Review it again before saving.')
    if (task.status === 'recovered' || task.status === 'results') return progress
    if (task.status !== 'pending')
      fail('UNCERTAIN_TASK', 'Check for an existing meal plan before starting another draft.')
    const dependency = progress.tasks.find(({ id }) => id === task.dependency)
    if (task.dependency !== null && !['results', 'recovered'].includes(dependency?.status ?? ''))
      fail('TASK_DEPENDENCY', 'Resolve the preceding task before saving this draft.')
    const { created } = one<{ created: number }>(
      'SELECT created FROM agent_requests WHERE uid=? AND session=? AND id=?',
      uid,
      session,
      id,
    )!
    const recorded = one<{ policy: string }>(
      'SELECT policy FROM agent_task_recovery_context WHERE uid=? AND request_id=? AND task=?',
      uid,
      id,
      taskId,
    )
    if (recorded?.policy !== recoveryPolicy(uid))
      fail(
        'STALE_POLICY',
        'The original meal constraints cannot be confirmed. Start a fresh meal-plan request.',
      )
    const draft = planningDraftInput(task.input, created)
    const key = agentTaskWriteKey(uid, id, taskId)
    if (!draft || !key || Date.now() - created >= lifetime)
      fail('STALE_TASK', 'Start a fresh meal-plan request.')
    const plan = generatePlanInTransaction(uid, draft, key)
    recordRequestTask(uid, id, taskId, 'recovered', {
      kind: 'results',
      text: 'Saved “' + plan.name + '”. Open Meal plans to review it.',
      planningTab: 'Meal plans',
      model: 'local',
      intent: 'planning-recovery',
      trace: [],
      tokens: null,
    })
    resumePlanningReadsInTx(uid, id)
    return agentRequestProgress(uid, session, id)
  })
}

function selectionCurrent(uid: number, id: string, taskId: number) {
  const prior = one<{ policy: string; created: number }>(
    `SELECT p.policy,r.created FROM agent_task_recovery_context p
    JOIN agent_requests r ON r.uid=p.uid AND r.id=p.request_id
    WHERE p.uid=? AND p.request_id=? AND p.task=? AND NOT EXISTS
    (SELECT 1 FROM agent_requests n WHERE n.uid=r.uid AND n.rowid>r.rowid)`,
    uid,
    id,
    taskId,
  )
  return !!prior && prior.policy === recoveryPolicy(uid) && Date.now() - prior.created < lifetime
}

export function agentRequestProgress(uid: number, session: string, id: string) {
  const row = one<RequestRow>(
    'SELECT * FROM agent_requests WHERE uid=? AND session=? AND id=?',
    uid,
    session,
    id,
  )
  if (!row) fail('NOT_FOUND', 'Request unavailable.', 404)
  const tasks = all<{
    id: number
    specialist: AgentTask['specialist']
    input: string
    status: string
    outcome: string | null
    revision: number
    dependency: number | null
  }>(
    `SELECT t.id,t.specialist,t.input,t.dependency,t.status,t.outcome,
       (SELECT COUNT(*) FROM agent_task_revisions r WHERE r.uid=t.uid AND r.request_id=t.request_id AND r.task=t.id) revision
       FROM agent_request_tasks t WHERE t.uid=? AND t.request_id=? ORDER BY t.id`,
    uid,
    id,
  ).map((task) => ({ ...task, outcome: task.outcome && JSON.parse(task.outcome) }))
  return {
    id,
    input: row.input,
    receipt:
      row.status === 'done' && row.reply ? (JSON.parse(row.reply) as Reply).order : undefined,
    status: row.status,
    tasks: tasks.map((task) => {
      const read =
        task.specialist === 'planning-read' ||
        (task.specialist === 'conversation' &&
          !!(
            accountRead(task.input) ||
            correctedDiscoveryRead(task.input) ||
            correctedMenuRead(task.input)
          ))
      const inFlightRead =
        read &&
        task.status === 'running' &&
        task.outcome?.readOnly === true &&
        retryableRead(task.outcome.tool) &&
        (task.dependency === null ||
          tasks.some(
            (t) => t.id === task.dependency && ['results', 'recovered'].includes(t.status),
          ))
      const ordinal = cartOrdinal(task.input)
      const pendingSelection =
        row.status === 'interrupted' &&
        task.specialist === 'conversation' &&
        task.status === 'pending' &&
        task.dependency !== null &&
        ordinal >= 0
      const parent = pendingSelection ? tasks.find((t) => t.id === task.dependency) : undefined
      const chosen =
        parent && ['recovered', 'results'].includes(parent.status)
          ? (parent.outcome?.choices?.[ordinal] as
              { id: string; name: string; price: number; restaurant: string } | undefined)
          : undefined
      const staleSelection = pendingSelection && !selectionCurrent(uid, id, task.id)
      const selected =
        chosen && !staleSelection
          ? {
              ...chosen,
              review: hash(
                JSON.stringify([
                  id,
                  task.id,
                  task.revision,
                  parent!.revision,
                  chosen,
                  one<{ version: number }>('SELECT version FROM users WHERE id=?', uid)?.version,
                  recoveryPolicy(uid),
                ]),
              ),
            }
          : undefined
      return {
        ...task,
        selected,
        staleSelection,
        editable:
          row.status === 'interrupted' &&
          ((pendingSelection && !staleSelection) ||
            (task.specialist === 'planning-write' &&
              task.status === 'pending' &&
              !!planningDraftInput(task.input)) ||
            (read &&
              (['pending', 'skipped'].includes(task.status) ||
                (task.specialist === 'planning-read' && task.status === 'running') ||
                (task.specialist === 'conversation' &&
                  (task.status === 'clarify' ||
                    (task.status === 'running' &&
                      (inFlightRead || (task.dependency === null && task.outcome === null)) &&
                      !one(
                        'SELECT 1 FROM agent_checkout_attempts WHERE uid=? AND request_id=?',
                        uid,
                        id,
                      ))))))),
        recoveryState: ['results', 'recovered', 'order', 'cart', 'cancel'].includes(task.status)
          ? 'Committed'
          : task.specialist !== 'planning-read' &&
              !inFlightRead &&
              ['running', 'preview', 'error'].includes(task.status)
            ? 'Uncertain'
            : ['pending', 'skipped', 'running', 'clarify'].includes(task.status)
              ? 'Pending'
              : task.status,
      }
    }),
  }
}

export function correctAgentPlanningRead(
  uid: number,
  session: string,
  id: string,
  taskId: number,
  text: string,
  revision: number,
) {
  const input = correctedPlanningRead(text)
  if (!input)
    fail(
      'INVALID_CORRECTION',
      'Choose a single planning or spending read. No write will be retried.',
      400,
    )
  return tx(() => {
    const progress = agentRequestProgress(uid, session, id)
    const task = progress.tasks.find(({ id }) => id === taskId)
    if (
      progress.status !== 'interrupted' ||
      task?.specialist !== 'planning-read' ||
      !['pending', 'running', 'skipped'].includes(task.status) ||
      task.revision !== revision
    )
      fail('STALE_TASK', 'Only an unfinished planning read can be edited.')
    run(
      'INSERT INTO agent_task_revisions VALUES(?,?,?,?,?,?,?)',
      uid,
      id,
      taskId,
      revision + 1,
      task.input,
      text,
      Date.now(),
    )
    run(
      "UPDATE agent_request_tasks SET input=?,status='pending',outcome=NULL WHERE uid=? AND request_id=? AND id=?",
      input,
      uid,
      id,
      taskId,
    )
    reconcileTasksInTx(uid, id)
    return agentRequestProgress(uid, session, id)
  })
}

export type TaskReconciliation = {
  id: number
  specialist: AgentTask['specialist']
  status: string
  outcome: WriteOutcome
  dependency: number | null
  revision: number
  safeToEdit: boolean
}

/**
 * Classify every task in a durable request workflow as NOT_APPLIED, COMMITTED,
 * or UNCERTAIN without re-executing any completed or uncertain write.
 */
export function reconcileAgentRequest(uid: number, session: string, id: string) {
  const progress = agentRequestProgress(uid, session, id)
  const tasks: TaskReconciliation[] = progress.tasks.map((task) => {
    const isWrite = task.specialist === 'planning-write'
    let outcome: WriteOutcome = 'NOT_APPLIED'
    if (task.recoveryState === 'Committed') {
      outcome = 'COMMITTED'
    } else if (isWrite && task.status === 'running') {
      const key = agentTaskWriteKey(uid, id, task.id)
      outcome = key && planWriteReceipt(uid, key) ? 'COMMITTED' : 'UNCERTAIN'
    } else if (task.recoveryState === 'Uncertain') {
      outcome = 'UNCERTAIN'
    }
    return {
      id: task.id,
      specialist: task.specialist,
      status: task.status,
      outcome,
      dependency: task.dependency,
      revision: task.revision,
      safeToEdit: task.editable,
    }
  })
  return { id: progress.id, originalInput: progress.input, status: progress.status, tasks }
}

/**
 * Generalized workflow correction for unfinished non-write tasks.
 * Never repeats completed writes or mutates committed task outcomes.
 */
export function correctWorkflowTask(
  uid: number,
  session: string,
  id: string,
  taskId: number,
  replacementText: string,
  revision: number,
) {
  const trimmed = replacementText.trim()
  if (trimmed.length > 500) fail('INVALID_CORRECTION', 'Enter at most 500 characters.', 400)
  if (!trimmed) fail('INVALID_CORRECTION', 'Replacement text cannot be empty.', 400)
  const existing = agentRequestProgress(uid, session, id).tasks.find((item) => item.id === taskId)
  if (!existing) fail('NOT_FOUND', 'Task unavailable.', 404)
  if (existing.specialist === 'planning-read') {
    return correctAgentPlanningRead(uid, session, id, taskId, trimmed, revision)
  }
  return tx(() => {
    const progress = agentRequestProgress(uid, session, id)
    const task = progress.tasks.find((item) => item.id === taskId)
    if (!task) fail('NOT_FOUND', 'Task unavailable.', 404)
    if (task.specialist === 'planning-write') {
      const key = agentTaskWriteKey(uid, id, taskId)
      const next = canonicalClause(trimmed)
      const original = planningDraftInput(task.input),
        updated = planningDraftInput(next)
      if (!task.editable || task.revision !== revision || !key || planWriteReceipt(uid, key))
        fail('STALE_TASK', 'Only an unstarted draft can be corrected.')
      if (!original || !updated || updated.budget > original.budget || updated.budget <= 0)
        fail('INVALID_CORRECTION', 'Enter a complete plan with the same or lower budget.', 400)
      run(
        'INSERT INTO agent_task_revisions VALUES(?,?,?,?,?,?,?)',
        uid,
        id,
        taskId,
        revision + 1,
        task.input,
        trimmed,
        Date.now(),
      )
      run(
        'UPDATE agent_request_tasks SET input=? WHERE uid=? AND request_id=? AND id=?',
        next,
        uid,
        id,
        taskId,
      )
      return agentRequestProgress(uid, session, id)
    }
    const ordinal = cartOrdinal(task.input)
    if (ordinal >= 0) {
      if (!task.editable || task.revision !== revision)
        fail('STALE_TASK', 'Only an unstarted selection can be changed.')
      const replacement = canonicalClause(trimmed)
      if (cartOrdinal(replacement) < 0)
        fail('INVALID_CORRECTION', 'Choose one of the first four menu options.', 400)
      run(
        'INSERT INTO agent_task_revisions VALUES(?,?,?,?,?,?,?)',
        uid,
        id,
        taskId,
        revision + 1,
        task.input,
        trimmed,
        Date.now(),
      )
      run(
        'UPDATE agent_request_tasks SET input=? WHERE uid=? AND request_id=? AND id=?',
        replacement,
        uid,
        id,
        taskId,
      )
      return agentRequestProgress(uid, session, id)
    }
    if (!(
      accountRead(task.input) ||
      correctedDiscoveryRead(task.input) ||
      correctedMenuRead(task.input)
    )) {
      fail('WRITE_PROTECTED', 'Write tasks cannot be overwritten or replayed automatically.', 409)
    }
    if (progress.status !== 'interrupted' || !task.editable || task.revision !== revision) {
      fail('STALE_TASK', 'Only an unfinished non-write task can be edited.')
    }
    const view = accountRead(trimmed)
    const query = correctedDiscoveryRead(trimmed)
    const menu = correctedMenuRead(trimmed)
    if (!query && !view && !menu)
      fail('INVALID_CORRECTION', 'Use one search, cart, order history or tracking request.', 400)
    const input = view || menu ? trimmed : 'Find ' + query
    run(
      'INSERT INTO agent_task_revisions VALUES(?,?,?,?,?,?,?)',
      uid,
      id,
      taskId,
      revision + 1,
      task.input,
      trimmed,
      Date.now(),
    )
    run(
      "UPDATE agent_request_tasks SET input=?,status='pending',outcome=NULL WHERE uid=? AND request_id=? AND id=?",
      input,
      uid,
      id,
      taskId,
    )
    return agentRequestProgress(uid, session, id)
  })
}

// A correction only changes the proposed ordinal. A separate user gesture binds
// that ordinal to one displayed item, price, cart version and task revision.
// The cart update and its task receipt share a single immediate transaction.
export function preparePendingSelection(
  uid: number,
  session: string,
  id: string,
  taskId: number,
  revision: number,
  review: string,
) {
  return tx(() => {
    const progress = agentRequestProgress(uid, session, id)
    const task = progress.tasks.find((t) => t.id === taskId)
    if (!task) fail('NOT_FOUND', 'Task unavailable.', 404)
    if (task.status === 'cart' && task.revision === revision && task.outcome?.prepared === review)
      return progress
    if (task.staleSelection)
      fail('STALE_POLICY', 'Review your current restrictions and start a fresh request.')
    if (
      !task.editable ||
      !task.selected ||
      task.revision !== revision ||
      task.selected.review !== review
    )
      fail('STALE_TASK', 'Refresh the request and review your choice before adding it.')
    const live = item(task.selected.id, effective(uid))
    if (
      live.name !== task.selected.name ||
      live.price !== task.selected.price ||
      live.restaurant !== task.selected.restaurant
    )
      fail('STALE_TASK', 'This menu option changed. Review the current menu.')
    const updated = changeInTx(uid, { mode: 'add', dish_id: live.id, quantity: 1 })
    recordRequestTask(
      uid,
      id,
      taskId,
      'cart',
      {
        kind: 'cart',
        intent: 'recovered-selection',
        text:
          'Added ' +
          live.name +
          ' · Cart ₹' +
          updated.total +
          '. Review your cart before checkout.',
        model: 'local',
        tokens: null,
        trace: [],
      },
      review,
    )
    return agentRequestProgress(uid, session, id)
  })
}

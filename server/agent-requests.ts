import { all, db, hash, one, run, tx } from './db.ts'
import { fail } from './schema.ts'
import { planningChat } from './planning-chat.ts'
import type { AgentTask } from './agent-supervisor.ts'
import type { Reply } from './agent.ts'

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
  tx(() => {
    for (const task of tasks)
      run(
        'INSERT INTO agent_request_tasks(uid,request_id,id,specialist,input,dependency) VALUES(?,?,?,?,?,?)',
        uid,
        id,
        task.id,
        task.specialist,
        task.text,
        task.dependsOn ?? null,
      )
  })
}

export function recordRequestTask(
  uid: number,
  request: string,
  task: number,
  status: string,
  reply?: Reply,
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
    const requests = all<{ uid: number; id: string; session: string }>(
      `SELECT a.uid,a.id,a.session FROM agent_requests a
       JOIN sessions s ON s.hash=a.session AND s.uid=a.uid AND s.expires>?
       WHERE a.status='interrupted' AND EXISTS (
         SELECT 1 FROM agent_request_tasks t WHERE t.uid=a.uid AND t.request_id=a.id
         AND t.specialist='planning-read' AND t.status IN ('pending','running')
       ) ORDER BY a.created DESC LIMIT 50`,
      Date.now(),
    )
    for (const request of requests) resumePlanningReadsInTx(request.uid, request.id)
  })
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
    resumePlanningReadsInTx(uid, id)
    return agentRequestProgress(uid, session, id)
  })
}
export function agentRequestProgress(uid: number, session: string, id: string) {
  const row = one<RequestRow>(
    'SELECT * FROM agent_requests WHERE uid=? AND session=? AND id=?',
    uid,
    session,
    id,
  )
  if (!row) fail('NOT_FOUND', 'Request unavailable.', 404)
  const tasks = all<{ id: number; status: string; outcome: string | null }>(
    'SELECT id,specialist,input,dependency,status,outcome FROM agent_request_tasks WHERE uid=? AND request_id=? ORDER BY id',
    uid,
    id,
  ).map((task) => ({ ...task, outcome: task.outcome && JSON.parse(task.outcome) }))
  return { id, input: row.input, status: row.status, tasks }
}

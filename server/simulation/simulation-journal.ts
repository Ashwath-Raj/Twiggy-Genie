import { mutate } from '../persistence/mutation-receipts.ts'
import { randomUUID } from 'node:crypto'
import { all, db, one, run, tx } from '../db.ts'
import { fail } from '../schema.ts'
import type {
  SimulationArm,
  SimulationConfig,
  SimulationEventCheckpoint,
  SimulationJobStatus,
  SimulationReport,
} from './simulation-contract.ts'

type RunContext = Pick<SimulationReport, 'build' | 'dataset' | 'inputs' | 'replayOf'>
type Job = Pick<SimulationJobStatus, 'id' | 'status' | 'started'> & {
  uid: number
  context: string
}
export const simulationAttemptLimit = 3

db.exec(`
  CREATE TABLE IF NOT EXISTS simulation_jobs (
    id TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    started INTEGER NOT NULL, status TEXT NOT NULL CHECK(status IN ('pending','running','complete','failed','cancelled')),
    context TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS simulation_single_worker ON simulation_jobs((1))
    WHERE status IN ('pending','running');
  CREATE INDEX IF NOT EXISTS simulation_job_owner ON simulation_jobs(uid,started);
  CREATE TABLE IF NOT EXISTS simulation_arm_journal (
    job TEXT NOT NULL REFERENCES simulation_jobs ON DELETE CASCADE,
    position INTEGER NOT NULL, attempts INTEGER NOT NULL, result TEXT,
    PRIMARY KEY(job,position)
  );
  CREATE TABLE IF NOT EXISTS simulation_event_journal (
    job TEXT NOT NULL, position INTEGER NOT NULL, tick INTEGER NOT NULL, checkpoint TEXT NOT NULL,
    PRIMARY KEY(job,position),
    FOREIGN KEY(job,position) REFERENCES simulation_arm_journal(job,position) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS simulation_event_effects (
    job TEXT NOT NULL,
    position INTEGER NOT NULL,
    event_id TEXT NOT NULL,
    tick INTEGER NOT NULL,
    effect_id TEXT NOT NULL,
    worker_id TEXT NOT NULL,
    attempt INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('started','completed','failed')),
    before_state TEXT NOT NULL,
    after_state TEXT,
    failure_reason TEXT,
    updated INTEGER NOT NULL,
    PRIMARY KEY(job,position,event_id,effect_id),
    FOREIGN KEY(job,position) REFERENCES simulation_arm_journal(job,position) ON DELETE CASCADE
  );
`)

export type EventEffectRecord = {
  job: string
  position: number
  event_id: string
  tick: number
  effect_id: string
  worker_id: string
  attempt: number
  state: 'started' | 'completed' | 'failed'
  before_state: unknown
  after_state: unknown | null
  failure_reason: string | null
  updated: number
}

/**
 * Idempotently record the start of a simulation event effect so crash recovery
 * never applies the same effect twice.
 */
export function beginSimulationEffect(entry: {
  job: string
  position: number
  eventId: string
  tick: number
  effectId: string
  workerId: string
  attempt: number
  beforeState: unknown
}): { alreadyCompleted: boolean; record: EventEffectRecord } {
  return tx(() => {
    const existing = one<Record<string, unknown>>(
      'SELECT * FROM simulation_event_effects WHERE job=? AND position=? AND event_id=? AND effect_id=?',
      entry.job,
      entry.position,
      entry.eventId,
      entry.effectId,
    )
    if (existing) {
      const parsed: EventEffectRecord = {
        job: String(existing.job),
        position: Number(existing.position),
        event_id: String(existing.event_id),
        tick: Number(existing.tick),
        effect_id: String(existing.effect_id),
        worker_id: String(existing.worker_id),
        attempt: Number(existing.attempt),
        state: existing.state as EventEffectRecord['state'],
        before_state: JSON.parse(String(existing.before_state)),
        after_state: existing.after_state ? JSON.parse(String(existing.after_state)) : null,
        failure_reason: existing.failure_reason ? String(existing.failure_reason) : null,
        updated: Number(existing.updated),
      }
      if (entry.tick !== parsed.tick)
        fail('EFFECT_CONFLICT', 'Effect tick changed during recovery.')
      if (parsed.state === 'completed') return { alreadyCompleted: true, record: parsed }
      if (entry.attempt <= parsed.attempt) fail('STALE_EFFECT', 'A new worker attempt is required.')
      // Only the disposable simulation worker may rebuild incomplete effects.
      const updated = Date.now()
      run(
        "UPDATE simulation_event_effects SET worker_id=?,attempt=?,before_state=?,state='started',failure_reason=NULL,updated=? WHERE job=? AND position=? AND event_id=? AND effect_id=?",
        entry.workerId,
        entry.attempt,
        JSON.stringify(entry.beforeState),
        updated,
        entry.job,
        entry.position,
        entry.eventId,
        entry.effectId,
      )
      return {
        alreadyCompleted: false,
        record: {
          ...parsed,
          state: 'started',
          attempt: entry.attempt,
          worker_id: entry.workerId,
          before_state: entry.beforeState,
          failure_reason: null,
          updated,
        },
      }
    }
    const now = Date.now()
    const beforeJson = JSON.stringify(entry.beforeState)
    run(
      `INSERT INTO simulation_event_effects VALUES(?,?,?,?,?,?,?,'started',?,NULL,NULL,?)`,
      entry.job,
      entry.position,
      entry.eventId,
      entry.tick,
      entry.effectId,
      entry.workerId,
      entry.attempt,
      beforeJson,
      now,
    )
    return {
      alreadyCompleted: false,
      record: {
        job: entry.job,
        position: entry.position,
        event_id: entry.eventId,
        tick: entry.tick,
        effect_id: entry.effectId,
        worker_id: entry.workerId,
        attempt: entry.attempt,
        state: 'started',
        before_state: entry.beforeState,
        after_state: null,
        failure_reason: null,
        updated: now,
      },
    }
  })
}

export function completeSimulationEffect(
  job: string,
  position: number,
  eventId: string,
  effectId: string,
  afterState: unknown,
  workerId: string,
) {
  const result = run(
    `UPDATE simulation_event_effects SET state='completed',after_state=?,failure_reason=NULL,updated=?
     WHERE job=? AND position=? AND event_id=? AND effect_id=? AND state='started' AND worker_id=?`,
    JSON.stringify(afterState),
    Date.now(),
    job,
    position,
    eventId,
    effectId,
    workerId,
  )
  if (!result.changes) fail('STALE_EFFECT', 'This worker no longer owns the pending effect.')
}

export function failSimulationEffect(
  job: string,
  position: number,
  eventId: string,
  effectId: string,
  reason: string,
  workerId: string,
) {
  const result = run(
    `UPDATE simulation_event_effects SET state='failed',failure_reason=?,updated=?
     WHERE job=? AND position=? AND event_id=? AND effect_id=? AND state='started' AND worker_id=?`,
    reason.slice(0, 240),
    Date.now(),
    job,
    position,
    eventId,
    effectId,
    workerId,
  )
  if (!result.changes) fail('STALE_EFFECT', 'This worker no longer owns the pending effect.')
}

export function simulationEventEffects(job: string, position?: number): EventEffectRecord[] {
  const rows =
    position === undefined
      ? all<Record<string, unknown>>(
          'SELECT * FROM simulation_event_effects WHERE job=? ORDER BY tick,event_id,effect_id',
          job,
        )
      : all<Record<string, unknown>>(
          'SELECT * FROM simulation_event_effects WHERE job=? AND position=? ORDER BY tick,event_id,effect_id',
          job,
          position,
        )
  return rows.map((row) => ({
    job: String(row.job),
    position: Number(row.position),
    event_id: String(row.event_id),
    tick: Number(row.tick),
    effect_id: String(row.effect_id),
    worker_id: String(row.worker_id),
    attempt: Number(row.attempt),
    state: row.state as EventEffectRecord['state'],
    before_state: JSON.parse(String(row.before_state)),
    after_state: row.after_state ? JSON.parse(String(row.after_state)) : null,
    failure_reason: row.failure_reason ? String(row.failure_reason) : null,
    updated: Number(row.updated),
  }))
}

export function simulationUnits(input: SimulationConfig) {
  const variants = input.candidate ? [input.baseline, input.candidate] : [input.baseline]
  return (input.restaurants ?? [undefined]).flatMap((restaurantId) =>
    variants.map((variant) => ({ variant, restaurantId })),
  )
}

export function createSimulationJob(
  uid: number,
  scope: string,
  key: string | undefined,
  input: unknown,
  context: () => RunContext,
) {
  const { id } = mutate(uid, scope, key, input, () => {
    if (unfinishedSimulation()) fail('BUSY', 'Another scenario is running.')
    const job: Job = {
      id: randomUUID(),
      uid,
      started: Date.now(),
      context: JSON.stringify(context()),
      status: 'pending',
    }
    run(
      'INSERT INTO simulation_jobs VALUES(?,?,?,?,?)',
      job.id,
      uid,
      job.started,
      job.status,
      job.context,
    )
    run(
      "DELETE FROM simulation_jobs WHERE uid=? AND started<? AND status NOT IN ('pending','running')",
      uid,
      job.started - 30 * 86400000,
    )
    return { id: job.id }
  })
  const job = one<Job>('SELECT * FROM simulation_jobs WHERE uid=? AND id=?', uid, id)
  return job ?? fail('NOT_FOUND', 'Simulation job unavailable.', 404)
}

export const unfinishedSimulation = () =>
  one<Job>("SELECT * FROM simulation_jobs WHERE status IN ('pending','running')")

export function listSimulationJobs(uid: number): SimulationJobStatus[] {
  const jobs = all<Job>(
    'SELECT * FROM simulation_jobs WHERE uid=? ORDER BY started DESC,rowid DESC LIMIT 12',
    uid,
  )
  return jobs.map(({ id, status, started, context }) => ({
    id,
    status,
    started,
    completedArms: one<{ n: number }>(
      'SELECT COUNT(*) n FROM simulation_arm_journal WHERE job=? AND result IS NOT NULL',
      id,
    )!.n,
    totalArms: simulationUnits((JSON.parse(context) as RunContext).inputs).length,
  }))
}

export function startSimulationJob(id: string) {
  return run(
    "UPDATE simulation_jobs SET status='running' WHERE id=? AND status IN ('pending','running')",
    id,
  ).changes
}

export function stopSimulationJob(id: string, status: 'cancelled' | 'failed') {
  run(
    "UPDATE simulation_jobs SET status=? WHERE id=? AND status IN ('pending','running')",
    status,
    id,
  )
}

export function checkpointSimulationArm(id: string, position: number, result: SimulationArm) {
  if (
    !run(
      `UPDATE simulation_arm_journal SET result=? WHERE job=? AND position=? AND result IS NULL
        AND EXISTS (SELECT 1 FROM simulation_jobs WHERE id=? AND status='running')`,
      JSON.stringify(result),
      id,
      position,
      id,
    ).changes
  )
    throw Error('CANCELLED')
}

export function checkpointSimulationEvent(
  id: string,
  position: number,
  state: SimulationEventCheckpoint,
) {
  if (
    !run(
      `INSERT INTO simulation_event_journal(job,position,tick,checkpoint)
       SELECT ?,?,?,? WHERE EXISTS (SELECT 1 FROM simulation_jobs WHERE id=? AND status='running')
       ON CONFLICT(job,position) DO UPDATE SET tick=excluded.tick,checkpoint=excluded.checkpoint
       WHERE excluded.tick>simulation_event_journal.tick`,
      id,
      position,
      state.tick,
      JSON.stringify(state),
      id,
    ).changes
  )
    throw Error('INVALID_CHECKPOINT')
}

export function simulationEventCheckpoint(id: string, position: number) {
  const row = one<{ checkpoint: string }>(
    'SELECT checkpoint FROM simulation_event_journal WHERE job=? AND position=?',
    id,
    position,
  )
  return row ? (JSON.parse(row.checkpoint) as SimulationEventCheckpoint) : undefined
}

export function nextSimulationAttempt(id: string, position: number) {
  return tx(() => {
    if (!one("SELECT 1 FROM simulation_jobs WHERE id=? AND status='running'", id))
      throw Error('CANCELLED')
    const row = one<{ attempts: number; result: string | null }>(
      'SELECT attempts,result FROM simulation_arm_journal WHERE job=? AND position=?',
      id,
      position,
    )
    if (row?.result) return { result: JSON.parse(row.result) as SimulationArm }
    const attempts = (row?.attempts ?? 0) + 1
    if (attempts > simulationAttemptLimit) throw Error('RETRY_LIMIT')
    run(
      `INSERT INTO simulation_arm_journal(job,position,attempts) VALUES(?,?,?)
        ON CONFLICT(job,position) DO UPDATE SET attempts=excluded.attempts`,
      id,
      position,
      attempts,
    )
    return { attempts }
  })
}

export function publishSimulationReport(job: Job, results: SimulationArm[]): SimulationReport {
  return tx(() => {
    const context = JSON.parse(job.context) as RunContext
    const report: SimulationReport = { ...context, id: job.id, started: job.started, results }
    if (
      !run("UPDATE simulation_jobs SET status='complete' WHERE id=? AND status='running'", job.id)
        .changes
    )
      throw Error('CANCELLED')
    run(
      'INSERT INTO simulation_runs VALUES(?,?,?,?)',
      report.id,
      job.uid,
      job.started,
      JSON.stringify(report),
    )
    run(
      'DELETE FROM simulation_runs WHERE uid=? AND started<? AND id NOT IN (SELECT id FROM simulation_runs WHERE uid=? ORDER BY started DESC,rowid DESC LIMIT 12)',
      job.uid,
      Date.now() - 86400000,
      job.uid,
    )
    run(
      "DELETE FROM simulation_arm_journal WHERE job IN (SELECT id FROM simulation_jobs WHERE uid=? AND status='complete' AND id NOT IN (SELECT id FROM simulation_runs WHERE uid=?))",
      job.uid,
      job.uid,
    )
    return report
  })
}

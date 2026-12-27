import { z } from 'zod'
import { db, hash, one, run, tx } from '../db.ts'
import { fail } from '../schema.ts'

export const mutationRequestKey = z.string().regex(/^[A-Za-z0-9._-]{8,128}$/)
const lifetime = 24 * 60 * 60 * 1000

db.exec(`
  CREATE TABLE IF NOT EXISTS mutation_receipts (
    uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    scope TEXT NOT NULL, key_hash TEXT NOT NULL, body_hash TEXT NOT NULL,
    response TEXT NOT NULL, expires INTEGER NOT NULL,
    PRIMARY KEY(uid,scope,key_hash)
  );
  CREATE INDEX IF NOT EXISTS mutation_receipt_expiry ON mutation_receipts(expires);
`)

export function pruneMutationReceipts(now = Date.now()) {
  run('DELETE FROM mutation_receipts WHERE expires<=?', now)
}

/** Call inside the business transaction. Persist acknowledgements and resource IDs only. */
export function mutationReceipt<T>(
  uid: number,
  scope: string,
  key: string | undefined,
  input: unknown,
  apply: () => T,
): T {
  if (key === undefined) return apply()
  const keyHash = hash(mutationRequestKey.parse(key))
  const signature = hash(JSON.stringify(input))
  const now = Date.now()
  pruneMutationReceipts(now)
  const prior = one<{ body_hash: string; response: string }>(
    'SELECT body_hash,response FROM mutation_receipts WHERE uid=? AND scope=? AND key_hash=?',
    uid,
    scope,
    keyHash,
  )
  if (prior) {
    if (prior.body_hash !== signature)
      fail('IDEMPOTENCY_CONFLICT', 'This request key was used with a different input.', 409)
    return JSON.parse(prior.response) as T
  }
  const count = one<{ n: number }>('SELECT COUNT(*) n FROM mutation_receipts WHERE uid=?', uid)!.n
  if (count >= 2000) fail('LIMIT', 'The request-key limit was reached for the day.', 429)
  const value = apply()
  run(
    'INSERT INTO mutation_receipts VALUES(?,?,?,?,?,?)',
    uid,
    scope,
    keyHash,
    signature,
    JSON.stringify(value),
    now + lifetime,
  )
  return value
}

export type WriteOutcome = 'NOT_APPLIED' | 'COMMITTED' | 'UNCERTAIN'

export type ReceiptReconciliation<T = unknown> = {
  outcome: WriteOutcome
  scope: string
  bodyConflict: boolean
  response?: T
}

/**
 * Inspect an idempotency receipt without executing or retrying the write.
 */
export function reconcileMutationReceipt<T = unknown>(
  uid: number,
  scope: string,
  key: string,
  input: unknown,
): ReceiptReconciliation<T> {
  const keyHash = hash(mutationRequestKey.parse(key))
  const signature = hash(JSON.stringify(input))
  pruneMutationReceipts(Date.now())
  const prior = one<{ body_hash: string; response: string }>(
    'SELECT body_hash,response FROM mutation_receipts WHERE uid=? AND scope=? AND key_hash=?',
    uid,
    scope,
    keyHash,
  )
  if (!prior) return { outcome: 'NOT_APPLIED', scope, bodyConflict: false }
  if (prior.body_hash !== signature) return { outcome: 'UNCERTAIN', scope, bodyConflict: true }
  const parsed = JSON.parse(prior.response) as T
  if (parsed === null) return { outcome: 'UNCERTAIN', scope, bodyConflict: false }
  return { outcome: 'COMMITTED', scope, bodyConflict: false, response: parsed }
}

export function mutate<T>(
  uid: number,
  scope: string,
  key: string | undefined,
  input: unknown,
  apply: () => T,
): T {
  return tx(() => mutationReceipt(uid, scope, key, input, apply))
}

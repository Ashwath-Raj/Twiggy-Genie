import { db, hash, one, run, tx } from '../db.ts'
import {
  mutationReceipt,
  mutationRequestKey,
  reconcileMutationReceipt,
  type WriteOutcome,
} from './mutation-receipts.ts'
import { fail } from '../schema.ts'

const active = new Map<string, Promise<unknown>>()

/**
 * Reserve a key before asynchronous work. Save only the reference needed to reload
 * the result, in the same transaction as the durable output when possible.
 */
export async function mutationJob<Reference, Result>(
  uid: number,
  operation: string,
  key: string | undefined,
  input: unknown,
  execute: (complete: (reference: Reference) => void) => Promise<Result>,
  recover: (reference: Reference) => Result | Promise<Result>,
): Promise<Result> {
  if (key === undefined) return execute(() => {})
  const digest = hash(mutationRequestKey.parse(key))
  const scope = 'job:' + operation
  const activeId = JSON.stringify([uid, scope, digest])
  let created = false
  const receipt = tx(() =>
    mutationReceipt<null | { reference: Reference }>(uid, scope, key, input, () => {
      created = true
      return null
    }),
  )
  if (receipt) return recover(receipt.reference)
  const running = active.get(activeId)
  if (running) return (await running) as Result
  if (!created)
    fail(
      'UNCERTAIN_MUTATION',
      'The earlier operation did not report a result. Review its state before starting a new operation.',
      409,
    )

  const finish = (reference: Reference) => {
    const save = () => {
      if (
        !run(
          "UPDATE mutation_receipts SET response=? WHERE uid=? AND scope=? AND key_hash=? AND response='null'",
          JSON.stringify({ reference }),
          uid,
          scope,
          digest,
        ).changes
      )
        throw Error('Mutation receipt unavailable')
    }
    if (db.isTransaction) save()
    else tx(save)
  }
  const work = execute(finish).finally(() => active.delete(activeId))
  active.set(activeId, work)
  const result = await work
  const stored = one<{ response: string }>(
    'SELECT response FROM mutation_receipts WHERE uid=? AND scope=? AND key_hash=?',
    uid,
    scope,
    digest,
  )
  if (!stored || stored.response === 'null') throw Error('Mutation result missing')
  return result
}

/**
 * Reconcile an asynchronous job key without starting or repeating work.
 */
export function reconcileMutationJob<Reference = unknown>(
  uid: number,
  operation: string,
  key: string,
  input: unknown,
): { outcome: WriteOutcome; bodyConflict: boolean; reference?: Reference } {
  const check = reconcileMutationReceipt<{ reference: Reference }>(
    uid,
    'job:' + operation,
    key,
    input,
  )
  if (check.outcome !== 'COMMITTED') {
    return { outcome: check.outcome, bodyConflict: check.bodyConflict }
  }
  return { outcome: 'COMMITTED', bodyConflict: false, reference: check.response?.reference }
}

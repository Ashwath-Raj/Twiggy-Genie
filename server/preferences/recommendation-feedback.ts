import { recordErasure } from '../persistence/erasures.ts'
import { z } from 'zod'
import { all, db, one, run, tx } from '../db.ts'
import { mutationReceipt } from '../persistence/mutation-receipts.ts'
import { did, fail } from '../schema.ts'

const retentionMs = 90 * 86400000
const feedbackInput = z.strictObject({
  dish_id: did,
  value: z.enum(['helpful', 'not_for_me']),
})
export type FeedbackValue = z.infer<typeof feedbackInput>['value']
type Feedback = { dish_id: string; value: FeedbackValue; at: number }

db.exec(`
  CREATE TABLE IF NOT EXISTS recommendation_feedback(
    uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    dish_id TEXT NOT NULL REFERENCES dishes(id),
    value TEXT NOT NULL CHECK(value IN ('helpful','not_for_me')),
    at INTEGER NOT NULL,
    PRIMARY KEY(uid,dish_id)
  );
  CREATE TABLE IF NOT EXISTS recommendation_feedback_history(
    id INTEGER PRIMARY KEY,
    uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    dish_id TEXT NOT NULL REFERENCES dishes(id),
    value TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS recommendation_feedback_history_owner
  ON recommendation_feedback_history(uid, at DESC);
`)

export function feedbackFor(uid: number) {
  const cutoff = Date.now() - retentionMs
  return all<Feedback>(
    'SELECT dish_id,value,at FROM recommendation_feedback WHERE uid=? AND at>=? ORDER BY at DESC,dish_id',
    uid,
    cutoff,
  )
}

export function feedbackHistory(uid: number) {
  return all<Feedback>(
    'SELECT dish_id,value,at FROM recommendation_feedback_history WHERE uid=? AND at>=? ORDER BY id DESC LIMIT 100',
    uid,
    Date.now() - retentionMs,
  )
}

export function setFeedback(uid: number, body: unknown, key?: string) {
  const { dish_id, value } = feedbackInput.parse(body)
  const { at } = tx(() =>
    mutationReceipt(uid, 'recommendation-feedback:set', key, { dish_id, value }, () => {
      if (!one('SELECT 1 FROM dishes WHERE id=?', dish_id))
        fail('NOT_FOUND', 'Dish unavailable.', 404)
      const existing = one<{ value: FeedbackValue; at: number }>(
        'SELECT value,at FROM recommendation_feedback WHERE uid=? AND dish_id=?',
        uid,
        dish_id,
      )
      if (existing?.value === value && existing.at >= Date.now() - retentionMs)
        return { at: existing.at }
      const at = Date.now()
      run(
        'INSERT INTO recommendation_feedback VALUES(?,?,?,?) ON CONFLICT(uid,dish_id) DO UPDATE SET value=excluded.value,at=excluded.at',
        uid,
        dish_id,
        value,
        at,
      )
      run(
        'INSERT INTO recommendation_feedback_history(uid,dish_id,value,at) VALUES(?,?,?,?)',
        uid,
        dish_id,
        value,
        at,
      )
      run(
        'DELETE FROM recommendation_feedback_history WHERE uid=? AND id NOT IN (SELECT id FROM recommendation_feedback_history WHERE uid=? ORDER BY id DESC LIMIT 100)',
        uid,
        uid,
      )
      return { at }
    }),
  )
  return { dish_id, value, at }
}

export function deleteRecommendationFeedback(uid: number, id: string, key?: string) {
  return tx(() =>
    mutationReceipt(uid, 'recommendation-feedback:delete', key, { id }, () => {
      clearRecommendationFeedback(uid, id)
      recordErasure(db, uid, 'feedback', id)
      return { ok: true }
    }),
  )
}

export function clearRecommendationFeedback(uid: number, dishId?: string) {
  // The caller owns the transaction when clearing all preference memory.
  const remove = () => {
    for (const table of ['recommendation_feedback', 'recommendation_feedback_history']) {
      if (dishId) run('DELETE FROM ' + table + ' WHERE uid=? AND dish_id=?', uid, did.parse(dishId))
      else run('DELETE FROM ' + table + ' WHERE uid=?', uid)
    }
  }
  if (db.isTransaction) remove()
  else tx(remove)
}
export function pruneRecommendationFeedback() {
  const cutoff = Date.now() - retentionMs
  for (const table of ['recommendation_feedback', 'recommendation_feedback_history'])
    run('DELETE FROM ' + table + ' WHERE at < ?', cutoff)
}

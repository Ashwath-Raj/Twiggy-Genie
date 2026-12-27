import { recordErasure } from '../persistence/erasures.ts'
import { all, one, db, run, user, tx } from '../db.ts'
import { fail } from '../schema.ts'
import { randomUUID } from 'node:crypto'

type Kind = 'plan created' | 'meal substituted' | 'dish substituted' | 'reminder prepared'
type Episode = { id: string; kind: Kind; source: string; detail: string; at: number }
const window = 90 * 86400000
db.exec(`
CREATE TABLE IF NOT EXISTS preference_episodes(
  id TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, kind TEXT NOT NULL,
  source TEXT NOT NULL, detail TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS episodes_by_owner ON preference_episodes(uid,at DESC);
CREATE INDEX IF NOT EXISTS episode_retention ON preference_episodes(at);
`)
export function rememberEpisode(uid: number, kind: Kind, source: string, detail: string) {
  if (!user(uid).memory) return
  const saved = () => {
    run(
      'INSERT INTO preference_episodes VALUES(?,?,?,?,?,?)',
      randomUUID(),
      uid,
      kind,
      source,
      detail.slice(0, 120),
      Date.now(),
    )
    run(
      'DELETE FROM preference_episodes WHERE uid=? AND id IN (SELECT id FROM preference_episodes WHERE uid=? ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET 50)',
      uid,
      uid,
    )
  }
  if (db.isTransaction) saved()
  else tx(saved)
}
export function episodes(uid: number) {
  return all<Episode>(
    'SELECT id,kind,source,detail,at FROM preference_episodes WHERE uid=? AND at>=? ORDER BY at DESC,rowid DESC',
    uid,
    Date.now() - window,
  )
}
export function forgetEpisode(uid: number, id: string) {
  if (!run('DELETE FROM preference_episodes WHERE uid=? AND id=?', uid, id).changes)
    fail('NOT_FOUND', 'Activity record not found.', 404)
  recordErasure(db, uid, 'episode', id)
}
export function pruneEpisodes() {
  run('DELETE FROM preference_episodes WHERE at<?', Date.now() - window)
}
export function eraseEpisodes(uid: number) {
  run('DELETE FROM preference_episodes WHERE uid=?', uid)
}

import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { existsSync, openSync, closeSync, lstatSync, chmodSync } from 'node:fs'

const lineage = (db: DatabaseSync) =>
  db.prepare("SELECT value FROM meta WHERE key='erasure-lineage'").get()?.value
function directory(db: DatabaseSync) {
  const path = db.prepare('PRAGMA database_list').get()?.file
  if (typeof path !== 'string' || !path) throw Error('Persistent storage required')
  return dirname(path)
}
// Register the journal before taking the first snapshot. It stays outside that snapshot.
export function initializeErasures(db: DatabaseSync) {
  db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE')
  try {
    if (!lineage(db)) {
      const id = randomUUID()
      const file = join(directory(db), id + '.erasures')
      closeSync(openSync(file, 'wx', 0o600))
      const journal = new DatabaseSync(file)
      try {
        journal.exec(
          'CREATE TABLE erased(seq INTEGER PRIMARY KEY AUTOINCREMENT, uid INTEGER, created INTEGER, kind TEXT, ref TEXT)',
        )
        journal.exec('CREATE TABLE identity(lineage TEXT PRIMARY KEY)')
        journal.prepare('INSERT INTO identity VALUES(?)').run(id)
      } finally {
        journal.close()
      }
      db.prepare("INSERT INTO meta VALUES('erasure-lineage',?)").run(id)
      db.exec("INSERT INTO meta VALUES('erasure-format','2')")
    }
    attach(db)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}
function attach(db: DatabaseSync, root = directory(db)) {
  const id = lineage(db)
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw Error('Invalid memory lineage')
  const file = join(root, id + '.erasures')
  if (!existsSync(file)) throw Error('Missing independent memory erasure journal')
  const info = lstatSync(file)
  if (!info.isFile() || info.nlink !== 1) throw Error('Invalid erasure journal')
  if (info.mode & 0o077) chmodSync(file, 0o600)
  if (!db.prepare("SELECT 1 FROM pragma_database_list WHERE name='privacy'").get())
    db.prepare('ATTACH DATABASE ? AS privacy').run(file)
  if (
    db.prepare("SELECT value FROM meta WHERE key='erasure-format'").get()?.value === '2' &&
    db.prepare('SELECT lineage FROM privacy.identity').get()?.lineage !== id
  )
    throw Error('Wrong erasure journal')
  db.prepare('SELECT seq FROM privacy.erased LIMIT 1').get()
}
function watermark(db: DatabaseSync, seq: number | bigint) {
  db.prepare("INSERT OR REPLACE INTO meta VALUES('erasure-offset',?)").run(String(seq))
}
export function recordErasure(
  db: DatabaseSync,
  uid: number,
  kind: 'all' | 'fact' | 'episode' | 'feedback',
  ref = '',
) {
  if (!lineage(db)) return
  if (!db.isTransaction) throw Error('Erasure requires a transaction')
  attach(db)
  const result = db
    .prepare(
      'INSERT INTO privacy.erased(uid,created,kind,ref) SELECT id,created,?,? FROM users WHERE id=?',
    )
    .run(kind, ref, uid)
  if (result.changes !== 1) throw Error('Unknown erasure owner')
  watermark(db, result.lastInsertRowid)
}
export function reconcileErasures(db: DatabaseSync, root: string) {
  if (!lineage(db)) throw Error('Legacy backup has no independent erasure manifest')
  attach(db, root)
  db.exec('BEGIN IMMEDIATE')
  try {
    const from = Number(
      db.prepare("SELECT value FROM meta WHERE key='erasure-offset'").get()?.value ?? 0,
    )
    const last = Number(db.prepare('SELECT COALESCE(MAX(seq),0) n FROM privacy.erased').get()?.n)
    if (!Number.isSafeInteger(from) || from < 0 || from > last) throw Error('Stale erasure journal')
    const high =
      db.prepare("SELECT seq FROM privacy.sqlite_sequence WHERE name='erased'").get()?.seq ?? 0
    if (
      high !== last ||
      db.prepare('SELECT COUNT(*) n FROM privacy.erased').get()?.n !== last ||
      db.prepare('PRAGMA privacy.integrity_check').get()?.integrity_check !== 'ok' ||
      db
        .prepare(
          "SELECT 1 FROM privacy.erased WHERE uid IS NULL OR created IS NULL OR kind IS NULL OR kind NOT IN ('all','fact','episode','feedback') OR ref IS NULL LIMIT 1",
        )
        .get()
    )
      throw Error('Incomplete erasure journal')
    for (const { uid, kind, ref } of db
      .prepare(
        'SELECT e.* FROM privacy.erased e JOIN users u ON u.id=e.uid AND u.created=e.created WHERE e.seq>? ORDER BY e.seq',
      )
      .all(from)) {
      if (kind === 'all') {
        for (const table of [
          'memory_facts',
          'memory_orders',
          'memory_revisions',
          'memory_cutoffs',
          'preference_episodes',
          'recommendation_feedback',
          'recommendation_feedback_history',
        ])
          db.prepare('DELETE FROM ' + table + ' WHERE uid=?').run(uid)
      } else if (kind === 'fact') {
        db.prepare('DELETE FROM memory_facts WHERE uid=? AND key=?').run(uid, ref)
        db.prepare('DELETE FROM memory_revisions WHERE uid=? AND key=?').run(uid, ref)
        db.prepare(
          'INSERT OR REPLACE INTO memory_cutoffs SELECT ?,?,COALESCE(MAX(seq),0) FROM memory_orders WHERE uid=?',
        ).run(uid, ref, uid)
      } else if (kind === 'episode')
        db.prepare('DELETE FROM preference_episodes WHERE uid=? AND id=?').run(uid, ref)
      else if (kind === 'feedback') {
        for (const table of ['recommendation_feedback', 'recommendation_feedback_history'])
          db.prepare('DELETE FROM ' + table + " WHERE uid=? AND (?='' OR dish_id=?)").run(
            uid,
            ref,
            ref,
          )
      } else throw Error('Unknown erasure event')
    }
    watermark(db, last)
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

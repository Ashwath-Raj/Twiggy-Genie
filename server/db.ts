import { AsyncLocalStorage } from 'node:async_hooks'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import type { Profile } from './schema.ts'
import { fail } from './schema.ts'
import { redactSecretsAndPII } from './security/redaction.ts'
const file = process.env.DB_PATH || 'var/twiggy.sqlite'
mkdirSync(dirname(file), { recursive: true })
export const db = new DatabaseSync(file)
db.exec(`
PRAGMA busy_timeout=5000;
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT);
CREATE TABLE IF NOT EXISTS restaurants(id TEXT PRIMARY KEY, city TEXT, body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS by_city ON restaurants(city);
CREATE TABLE IF NOT EXISTS dishes(id TEXT PRIMARY KEY,rid TEXT REFERENCES restaurants,body TEXT NOT NULL,available INTEGER DEFAULT 1);
CREATE INDEX IF NOT EXISTS by_restaurant ON dishes(rid);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT NOT NULL,version INTEGER DEFAULT 0,created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER REFERENCES users ON DELETE CASCADE,expires INTEGER);
CREATE TABLE IF NOT EXISTS cart(uid INTEGER REFERENCES users ON DELETE CASCADE,did TEXT REFERENCES dishes,qty INTEGER CHECK(qty BETWEEN 1 AND 100),PRIMARY KEY(uid,did));
CREATE TABLE IF NOT EXISTS confirmations(hash TEXT PRIMARY KEY,uid INTEGER REFERENCES users ON DELETE CASCADE,version INTEGER, fingerprint TEXT,expires INTEGER,renewed INTEGER);
CREATE INDEX IF NOT EXISTS preview_owner ON confirmations(uid);
CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,uid INTEGER REFERENCES users ON DELETE CASCADE,receipt TEXT,status TEXT,created INTEGER,confirmation TEXT UNIQUE);
CREATE INDEX IF NOT EXISTS by_owner ON orders(uid,created);
CREATE TABLE IF NOT EXISTS dialogue(uid INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE,state TEXT);
CREATE TABLE IF NOT EXISTS invitations(hash TEXT PRIMARY KEY,uid INTEGER REFERENCES users ON DELETE CASCADE,expires INTEGER,rid TEXT REFERENCES restaurants);
CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY,uid INTEGER REFERENCES users ON DELETE CASCADE,guest INTEGER REFERENCES users ON DELETE CASCADE,body TEXT,expires INTEGER);
CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,started INTEGER,build TEXT,dataset TEXT,metrics TEXT);
CREATE TABLE IF NOT EXISTS cases(run TEXT REFERENCES runs,id INTEGER,category TEXT,passed INTEGER,failure TEXT,record TEXT,PRIMARY KEY(run,id));
CREATE INDEX IF NOT EXISTS case_filter ON cases(category,passed,failure);
CREATE VIRTUAL TABLE IF NOT EXISTS case_text USING fts5(run UNINDEXED,id UNINDEXED,content);
`)
export const requestStorage = new AsyncLocalStorage<{
  reads: number
  writes: number
  transactions: number
  rollbacks: number
}>()
function counted(field: 'reads' | 'writes' | 'transactions' | 'rollbacks') {
  const stats = requestStorage.getStore()
  if (stats) stats[field]++
}
export const one = <T>(sql: string, ...args: SQLInputValue[]) => {
  counted('reads')
  return db.prepare(sql).get(...args) as T | undefined
}
export const all = <T>(sql: string, ...args: SQLInputValue[]) => {
  counted('reads')
  return db.prepare(sql).all(...args) as T[]
}
export const run = (sql: string, ...args: SQLInputValue[]) => {
  counted('writes')
  return db.prepare(sql).run(...args)
}
let rollbackCallbacks: (() => void)[] | null = null
export function onTxRollback(cb: () => void) {
  if (rollbackCallbacks) rollbackCallbacks.push(cb)
}
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  counted('transactions')
  const pending: (() => void)[] = []
  rollbackCallbacks = pending
  try {
    const value = fn()
    rollbackCallbacks = null
    db.exec('COMMIT')
    return value
  } catch (e) {
    rollbackCallbacks = null
    db.exec('ROLLBACK')
    counted('rollbacks')
    for (const cb of pending) {
      try {
        cb()
      } catch {
        // Diagnostic callbacks must never mask the authoritative transaction error.
      }
    }
    throw e
  }
}
export const random = () => randomBytes(32).toString('base64url')
export const hash = (s: string) => createHash('sha256').update(s).digest('hex')
export function log(event: string, fields: Record<string, unknown> = {}) {
  if (process.env.QUIET !== '1') {
    const { uid, ...details } = fields
    console.log(
      JSON.stringify(
        redactSecretsAndPII({
          time: new Date().toISOString(),
          event,
          ...details,
          ...(typeof uid === 'number' ? { account: hash('account:' + uid).slice(0, 16) } : {}),
        }),
      ),
    )
  }
}
export function user(uid: number): Profile {
  const row = one<{ profile: string }>('SELECT profile FROM users WHERE id=?', uid)
  return row ? JSON.parse(row.profile) : fail('AUTH', 'Sign in again.', 401)
}

import type { RequestHandler } from 'express'
import { db, one, all } from './db.ts'
import { fail } from './schema.ts'

db.exec(`
CREATE TABLE IF NOT EXISTS platform_operators(uid INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS restaurant_operators(uid INTEGER REFERENCES users ON DELETE CASCADE,rid TEXT REFERENCES restaurants ON DELETE CASCADE,PRIMARY KEY(uid,rid));
`)
export function isPlatformOperator(uid: number) {
  return !!one('SELECT 1 FROM platform_operators WHERE uid=?', uid)
}
export function access(uid: number) {
  const platform = isPlatformOperator(uid)
  const rows = platform
    ? all<{ id: string }>('SELECT id FROM restaurants ORDER BY id')
    : all<{ id: string }>('SELECT rid id FROM restaurant_operators WHERE uid=? ORDER BY rid', uid)
  return { platform, restaurants: rows.map((r) => r.id) }
}
export const requireOperator: RequestHandler = (_req, res, next) => {
  if (!isPlatformOperator(res.locals.uid))
    fail('FORBIDDEN', 'Platform operator access required.', 403)
  next()
}
export function restaurantAccess(uid: number, rid: string) {
  if (!access(uid).restaurants.includes(rid))
    fail('FORBIDDEN', 'This restaurant is outside your operator access.', 403)
}

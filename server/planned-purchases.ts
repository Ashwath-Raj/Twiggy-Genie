import { all, db, run } from './db.ts'

db.exec(`
  CREATE TABLE IF NOT EXISTS planned_cart_quotes(
    uid INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    cart_version INTEGER NOT NULL,
    promised_total INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS planned_purchases(
    order_id TEXT PRIMARY KEY REFERENCES orders ON DELETE CASCADE,
    promised_total INTEGER NOT NULL
  );
`)

export function quotePlannedPurchase(uid: number, version: number, estimate: number) {
  run('INSERT OR REPLACE INTO planned_cart_quotes VALUES(?,?,?)', uid, version, estimate)
}

export function linkPlannedPurchase(uid: number, version: number, order: string) {
  run(
    'INSERT INTO planned_purchases SELECT ?,promised_total FROM planned_cart_quotes WHERE uid=? AND cart_version=?',
    order,
    uid,
    version,
  )
  run('DELETE FROM planned_cart_quotes WHERE uid=?', uid)
}

export function plannedPurchases(uid: number, start: number, end: number) {
  const orders = all<{ id: string; planned: number; actual: number; created: number }>(
    `SELECT o.id,p.promised_total planned,json_extract(o.receipt,'$.subtotal') actual,o.created
       FROM planned_purchases p JOIN orders o ON o.id=p.order_id
       WHERE o.uid=? AND o.status NOT IN ('CANCELLED','REJECTED') AND o.created>=? AND o.created<?
       ORDER BY o.created DESC,o.id`,
    uid,
    start,
    end,
  )
  const planned = orders.reduce((total, order) => total + order.planned, 0)
  const actual = orders.reduce((total, order) => total + order.actual, 0)
  return { orders, planned, actual, variance: actual - planned }
}

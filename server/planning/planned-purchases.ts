import { all, db, one, run } from '../db.ts'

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
  CREATE TABLE IF NOT EXISTS planned_cart_origins(
    uid INTEGER PRIMARY KEY REFERENCES planned_cart_quotes ON DELETE CASCADE,
    plan_id TEXT NOT NULL,
    slot INTEGER NOT NULL,
    did TEXT NOT NULL,
    quantity INTEGER NOT NULL,
    FOREIGN KEY(uid,did) REFERENCES cart(uid,did) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS planned_purchase_origins(
    order_id TEXT PRIMARY KEY REFERENCES planned_purchases ON DELETE CASCADE,
    plan_id TEXT NOT NULL,
    slot INTEGER NOT NULL,
    actual INTEGER NOT NULL,
    unplanned INTEGER NOT NULL
  );
`)

type PlanSlot = { planId: string; slot: number; dish: string; quantity: number }

export function quotePlannedPurchase(
  uid: number,
  version: number,
  estimate: number,
  slot: PlanSlot,
) {
  run('INSERT OR REPLACE INTO planned_cart_quotes VALUES(?,?,?)', uid, version, estimate)
  run(
    'INSERT INTO planned_cart_origins VALUES(?,?,?,?,?)',
    uid,
    slot.planId,
    slot.slot,
    slot.dish,
    slot.quantity,
  )
}

export function linkPlannedPurchase(
  uid: number,
  order: string,
  cart: {
    version: number
    subtotal: number
    items: { id: string; price: number; quantity: number }[]
  },
) {
  const origin = one<{ plan_id: string; slot: number; did: string; quantity: number }>(
    'SELECT plan_id,slot,did,quantity FROM planned_cart_origins WHERE uid=?',
    uid,
  )
  if (origin) {
    const line = cart.items.find((item) => item.id === origin.did)
    if (line) {
      const actual = line.price * Math.min(line.quantity, origin.quantity)
      run(
        'INSERT INTO planned_purchases SELECT ?,promised_total FROM planned_cart_quotes WHERE uid=?',
        order,
        uid,
      )
      run(
        'INSERT INTO planned_purchase_origins VALUES(?,?,?,?,?)',
        order,
        origin.plan_id,
        origin.slot,
        actual,
        cart.subtotal - actual,
      )
    }
  } else {
    run(
      'INSERT INTO planned_purchases SELECT ?,promised_total FROM planned_cart_quotes WHERE uid=? AND cart_version=?',
      order,
      uid,
      cart.version,
    )
  }
  run('DELETE FROM planned_cart_quotes WHERE uid=?', uid)
}

type Attribution = {
  id: string
  planned: number
  actual: number
  created: number
  planId: string | null
  slot: number | null
  unplanned: number
}

export function plannedPurchases(uid: number, start: number, end: number) {
  const orders = all<Attribution>(
    `SELECT o.id,p.promised_total planned,
       COALESCE(l.actual,json_extract(o.receipt,'$.subtotal')) actual,
       o.created,l.plan_id planId,l.slot,COALESCE(l.unplanned,0) unplanned
       FROM planned_purchases p JOIN orders o ON o.id=p.order_id
       LEFT JOIN planned_purchase_origins l ON l.order_id=p.order_id
       WHERE o.uid=? AND o.status NOT IN ('CANCELLED','REJECTED') AND o.created>=? AND o.created<?
       ORDER BY o.created DESC,o.id`,
    uid,
    start,
    end,
  )
  const planned = orders.reduce((total, order) => total + order.planned, 0)
  const actual = orders.reduce((total, order) => total + order.actual, 0)
  const unplanned = orders.reduce((total, order) => total + order.unplanned, 0)
  const plans = new Map<
    string,
    { planId: string; slots: number[]; planned: number; actual: number; unplanned: number }
  >()
  for (const order of orders) {
    if (!order.planId || order.slot === null) continue
    const plan = plans.get(order.planId) ?? {
      planId: order.planId,
      slots: [],
      planned: 0,
      actual: 0,
      unplanned: 0,
    }
    if (!plan.slots.includes(order.slot)) plan.slots.push(order.slot)
    plan.planned += order.planned
    plan.actual += order.actual
    plan.unplanned += order.unplanned
    plans.set(order.planId, plan)
  }
  return {
    orders,
    plans: [...plans.values()],
    planned,
    actual,
    unplanned,
    variance: actual - planned,
  }
}

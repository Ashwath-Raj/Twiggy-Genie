import { linkPlannedPurchase } from './planning/planned-purchases.ts'
import './orders/order-audit.ts'
import { initializeOrderSimulation, orderSimulation } from './simulation/simulation-events.ts'
import { memory } from './memory.ts'
import { manualFulfillment, checkStock, allocate, restoreStock } from './inventory.ts'
import { verifyGroupCheckout, recordGroupOrder } from './groups.ts'
import { changed, clearOrderContext, effective, restrictions } from './policy.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { all, db, run, one, user, tx, log, random, hash } from './db.ts'
import { item, validate } from './catalogue.ts'
import { mutationReceipt, mutationRequestKey } from './persistence/mutation-receipts.ts'
import { edit, fail, profile, type Profile } from './schema.ts'
const version = (uid: number) =>
  one<{ version: number }>('SELECT version FROM users WHERE id=?', uid)!.version
export function updateProfile(uid: number, input: Partial<Profile>, key?: string, partial = false) {
  return tx(() => {
    const { removed } = mutationReceipt(uid, 'profile', key, { input, partial }, () => {
      const p = profile.parse(partial ? { ...user(uid), ...input } : input)
      run('UPDATE users SET profile=? WHERE id=?', JSON.stringify(p), uid)
      // Retain history while invalidating references, filters and approval from the previous profile.
      clearOrderContext(uid)
      changed(uid)
      // Clear any items invalidated by stricter policy or a new delivery city.
      const removed: string[] = []
      for (const d of cart(uid).items) {
        if (d.city !== p.city || d.blocked) {
          run('DELETE FROM cart WHERE uid=? AND did=?', uid, d.id)
          removed.push(d.name)
        }
      }
      if (cart(uid).total > p.budget) {
        removed.push(...cart(uid).items.map((d) => d.name))
        run('DELETE FROM cart WHERE uid=?', uid)
      }
      return { removed }
    })
    return { profile: user(uid), removed }
  })
}
export function cart(uid: number, strict = false) {
  const p = effective(uid)
  const items = all<{ did: string; qty: number }>(
    'SELECT did,qty FROM cart WHERE uid=? ORDER BY rowid',
    uid,
  ).map(({ did, qty }) => {
    const d = item(did, p)
    let blocked: string | undefined
    try {
      validate(d, p)
      checkStock(did, qty)
    } catch (e) {
      if (strict) throw e
      blocked = (e as Error).message
    }
    return { ...d, quantity: qty, subtotal: d.price * qty, blocked }
  })
  const subtotal = items.reduce((s, i) => s + i.subtotal, 0)
  const delivery_fee = 0,
    tax = 0,
    discount = 0
  const total = subtotal + delivery_fee + tax - discount
  const blocked =
    items.find((i) => i.blocked)?.blocked ??
    (total > p.budget
      ? 'Cart total exceeds your ₹' + p.budget + ' limit. Reduce the quantity.'
      : undefined)
  if (strict && total > p.budget)
    fail(
      'BUDGET',
      'That would exceed your ₹' +
        p.budget +
        ' budget. Reduce the quantity or review the cart limits.',
    )
  return {
    items,
    total,
    version: version(uid),
    eta: Math.max(0, ...items.map((i) => i.eta)),
    subtotal,
    delivery_fee,
    tax,
    discount,
    blocked,
    limits: {
      diet: p.diet,
      allergens: p.allergens,
      budget: p.budget,
      ...(p.perItemPrice !== undefined ? { perItemPrice: p.perItemPrice } : {}),
      unresolved: !!p.unresolved,
    },
    destination: p.addresses[0]?.label ?? p.city + ' centre',
    city: p.city,
  }
}
export type Cart = ReturnType<typeof cart>
export function changeInTx(uid: number, input: z.infer<typeof edit>) {
  const { dish_id: id, mode, quantity, replace_dish_id, max_total } = input
  if (!quantity && mode !== 'set') fail('QUANTITY', 'Choose at least one item.')
  // Deleting a cart line drops its attribution. Only an explicit replacement
  // may carry the slot across that deletion within this transaction.
  const origin = replace_dish_id
    ? one<{ plan_id: string; slot: number; quantity: number }>(
        'SELECT plan_id,slot,quantity FROM planned_cart_origins WHERE uid=? AND did=?',
        uid,
        replace_dish_id,
      )
    : undefined
  if (
    replace_dish_id &&
    !run('DELETE FROM cart WHERE uid=? AND did=?', uid, replace_dish_id).changes
  )
    fail('STALE', 'The original item is no longer in the cart.')
  const prev = one<{ qty: number }>('SELECT qty FROM cart WHERE uid=? AND did=?', uid, id)
  const qty = quantity + (mode === 'add' ? (prev?.qty ?? 0) : 0)
  if (qty > 100) fail('QUANTITY', 'Maximum 100 per item.')
  if (!qty) {
    if (!run('DELETE FROM cart WHERE uid=? AND did=?', uid, id).changes)
      fail('NOT_FOUND', 'Item not in cart.', 404)
  } else if (qty !== prev?.qty) {
    const p = effective(uid),
      d = item(id, p)
    validate(d, p)
    if (cart(uid).items.some((i) => i.restaurant_id !== d.restaurant_id))
      fail('MIXED', 'One restaurant per order. Finish this cart or remove its items first.')
    run(
      'INSERT INTO cart VALUES(?,?,?) ON CONFLICT(uid,did) DO UPDATE SET qty=excluded.qty',
      uid,
      id,
      qty,
    )
  }
  if (origin && quantity > 0) {
    run(
      'INSERT INTO planned_cart_origins(uid,plan_id,slot,did,quantity) VALUES(?,?,?,?,?)',
      uid,
      origin.plan_id,
      origin.slot,
      id,
      Math.min(quantity, origin.quantity),
    )
  }
  if (replace_dish_id || qty !== prev?.qty) changed(uid)
  const c = cart(uid, qty > 0)
  if (max_total && c.total > max_total)
    fail('BUDGET', 'The new total would exceed ₹' + max_total + '.')
  return c
}
function applyChange(uid: number, input: z.infer<typeof edit>) {
  let result = changeInTx(uid, input)
  for (const extra of input.also ?? [])
    result = changeInTx(uid, { ...extra, mode: 'add', max_total: input.max_total })
  return result
}
export const change = (uid: number, input: z.infer<typeof edit>) =>
  tx(() => applyChange(uid, input))

db.exec(`
  CREATE TABLE IF NOT EXISTS cart_requests (
    uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    key_hash TEXT NOT NULL,
    body_hash TEXT NOT NULL,
    expires INTEGER NOT NULL,
    PRIMARY KEY(uid,key_hash)
  );
  CREATE INDEX IF NOT EXISTS cart_request_expiry ON cart_requests(expires);
`)
const requestLifetime = 24 * 60 * 60 * 1000
export const cartRequestKey = mutationRequestKey
export function changeOnce(uid: number, input: z.infer<typeof edit>, key: string) {
  const signature = hash(JSON.stringify(input))
  const keyHash = hash(key)
  return tx(() => {
    const now = Date.now()
    run('DELETE FROM cart_requests WHERE expires<=?', now)
    const prior = one<{ body_hash: string }>(
      'SELECT body_hash FROM cart_requests WHERE uid=? AND key_hash=?',
      uid,
      keyHash,
    )
    if (prior) {
      if (prior.body_hash !== signature)
        fail('IDEMPOTENCY_CONFLICT', 'This cart request key was used with a different edit.')
      // The mutation already happened. Reflect current catalogue and cart state with no second write.
      return { cart: cart(uid), replayed: true }
    }
    const active = one<{ n: number }>('SELECT COUNT(*) n FROM cart_requests WHERE uid=?', uid)!.n
    if (active >= 2000) fail('LIMIT', 'Cart request-key limit reached for the day.', 429)
    const result = applyChange(uid, input)
    run('INSERT INTO cart_requests VALUES(?,?,?,?)', uid, keyHash, signature, now + requestLifetime)
    return { cart: result, replayed: false }
  })
}

// UID is the cart key. Hash only a freshly recomputed, canonical server snapshot.
const fingerprint = (uid: number, session: string, c: Cart) =>
  hash(JSON.stringify([uid, session, user(uid), restrictions(uid), c]))
function verifySession(uid: number, session: string) {
  if (!one('SELECT 1 FROM sessions WHERE uid=? AND hash=? AND expires>?', uid, session, Date.now()))
    fail('AUTH', 'Sign in and review this order again.', 401)
}
export const previewInput = z.strictObject({
  renew_confirmation_id: z.string().min(32).max(100).optional(),
})
function check(uid: number, session: string, id: string, c: Cart) {
  const row = one<{ version: number; expires: number; renewed: number; fingerprint: string }>(
    'SELECT * FROM confirmations WHERE uid=? AND session=? AND hash=?',
    uid,
    session,
    hash(id),
  )
  if (
    !row ||
    row.expires <= Date.now() ||
    row.version !== c.version ||
    row.fingerprint !== fingerprint(uid, session, c)
  )
    fail(
      'INVALID_CONFIRMATION',
      'Preview missing, changed, used or expired. Review the cart again.',
    )
  return row
}
export function preview(uid: number, session: string, renew?: string, key?: string) {
  return tx(() => {
    verifySession(uid, session)
    let fresh = false
    mutationReceipt(uid, 'order:preview', key, { session, renew }, () => {
      fresh = true
      return { issued: true }
    })
    if (!fresh)
      fail(
        'PREVIEW_ALREADY_ISSUED',
        'This request already issued a preview. Start a fresh review with a new request key if the approval ticket was lost.',
      )
    const c = cart(uid, true)
    verifyGroupCheckout(uid, c)
    if (!c.items.length) fail('EMPTY', 'Add a dish before checking out.')
    if (renew) {
      const row = check(uid, session, renew, c)
      if (row.renewed || c.total <= 2000) fail('INVALID_RENEWAL', 'Start a fresh preview.')
    }
    const confirmation_id = random(),
      issued = Date.now(),
      expires_at = issued + 300000
    run('DELETE FROM confirmations WHERE uid=?', uid)
    run(
      'INSERT INTO confirmations(hash,uid,version,fingerprint,expires,renewed,session,issued) VALUES(?,?,?,?,?,?,?,?)',
      hash(confirmation_id),
      uid,
      c.version,
      fingerprint(uid, session, c),
      expires_at,
      Number(!!renew),
      session,
      issued,
    )
    log('preview', { uid, version: c.version, renewed: !!renew })
    return { ...c, confirmation_id, expires_at, requires_renewal: c.total > 2000 && !renew }
  })
}
export const stages = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'] as const
export type Order = Cart & {
  order_id: string
  status: (typeof stages)[number] | 'CANCELLED' | 'REJECTED'
  created: number
  simulated: true
  simulation?: ReturnType<typeof orderSimulation>
}
export function placeOrder(uid: number, session: string, confirmation: string, key?: string) {
  let placed = false
  const result = tx(() => {
    verifySession(uid, session)
    const id = mutationReceipt(uid, 'order:place', key, { confirmation }, () => {
      placed = true
      const c = cart(uid, true)
      verifyGroupCheckout(uid, c)
      const row = check(uid, session, confirmation, c)
      if (c.total > 2000 && !row.renewed)
        fail(
          'RENEW',
          'Above ₹2,000. Ask again and call preview_order with renew_confirmation_id before final approval.',
        )
      const id = randomUUID(),
        now = Date.now()
      if (
        !run(
          'DELETE FROM confirmations WHERE uid=? AND session=? AND hash=? AND expires>?',
          uid,
          session,
          hash(confirmation),
          now,
        ).changes
      )
        fail('EXPIRED', 'Preview expired.')
      run(
        "INSERT INTO orders VALUES(?,?,?,'PLACED',?,?)",
        id,
        uid,
        JSON.stringify(c),
        now,
        hash(confirmation),
      )
      linkPlannedPurchase(uid, id, c)
      initializeOrderSimulation(id, c.items[0].restaurant_id)
      if (user(uid).memory) memory(uid)
      allocate(id, c.items)
      recordGroupOrder(uid, id)
      run('DELETE FROM cart WHERE uid=?', uid)
      run('DELETE FROM order_policy WHERE uid=?', uid)
      clearOrderContext(uid)
      run('DELETE FROM invitations WHERE uid=?', uid)
      run('DELETE FROM proposals WHERE uid=?', uid)
      changed(uid)
      return id
    })
    return readOrder(uid, id)
  })
  if (placed) log('placed', { uid, order: result.order_id })
  return result
}
type Row = { id: string; receipt: string; status: Order['status']; created: number }
export function readOrder(uid: number, id: string): Order {
  const row = one<Row>('SELECT * FROM orders WHERE uid=? AND id=?', uid, id)
  if (!row) fail('NOT_FOUND', 'Order not found.', 404)
  return {
    ...JSON.parse(row.receipt),
    status: row.status,
    order_id: id,
    created: row.created,
    simulated: true,
    simulation: orderSimulation(id),
  }
}
export function transition(uid: number, id: string, from: Order['status'], to: Order['status']) {
  const allowed =
    to === 'CANCELLED'
      ? from === 'PLACED' || from === 'ACCEPTED'
      : to === 'REJECTED'
        ? from === 'PLACED'
        : stageNumber(from) >= 0 && stages[stageNumber(from) + 1] === to
  if (!allowed) fail('STATE', 'This order can no longer be changed.')
  if (
    !run('UPDATE orders SET status=? WHERE uid=? AND id=? AND status=?', to, uid, id, from).changes
  )
    fail('STALE', 'Refresh the order status.')
  log('transition', { uid, order: id, from, to })
}
const stageNumber = (status: Order['status']) => stages.findIndex((stage) => stage === status)
const step = Math.max(1000, Number(process.env.STEP_MS) || 30000)
export function track(uid: number, id: string) {
  const o = readOrder(uid, id)
  if (o.items.length && manualFulfillment(o.items[0].restaurant_id)) return o
  const elapsed = Date.now() - o.created
  const delay = orderSimulation(id)
  const trackable = !(o.status === 'REJECTED' || o.status === 'CANCELLED')
  let index = stageNumber(o.status)
  while (trackable && index < stages.length - 1) {
    const upcoming = index + 1
    const additional =
      upcoming >= 3 ? delay.preparation * 60000 + (upcoming === 4 ? delay.delivery * 60000 : 0) : 0
    if (elapsed < upcoming * step + additional) break
    transition(uid, id, o.status, stages[upcoming])
    o.status = stages[upcoming]
    index = upcoming
  }
  return o
}
export function tick() {
  for (const r of all<{ uid: number; id: string }>(
    "SELECT uid,id FROM orders WHERE status NOT IN ('DELIVERED','CANCELLED','REJECTED')",
  ))
    track(r.uid, r.id)
}
export const history = (uid: number) =>
  all<{ id: string }>('SELECT id FROM orders WHERE uid=? ORDER BY created DESC LIMIT 100', uid).map(
    (o) => track(uid, o.id),
  )
export function cancel(uid: number, id: string, key?: string) {
  return tx(() => {
    mutationReceipt(uid, 'order:cancel', key, { id }, () => {
      const order = track(uid, id)
      transition(uid, id, order.status, 'CANCELLED')
      restoreStock(id)
      memory(uid)
      return { id }
    })
    return readOrder(uid, id)
  })
}

export function rejectOrderInTx(uid: number, id: string) {
  const current = track(uid, id)
  transition(uid, id, current.status, 'REJECTED')
  restoreStock(id)
  memory(uid)
  return readOrder(uid, id)
}

export function rejectOrder(uid: number, id: string) {
  return tx(() => rejectOrderInTx(uid, id))
}

export function reorder(uid: number, id: string, key?: string) {
  return tx(() => {
    mutationReceipt(uid, 'order:reorder', key, { id }, () => {
      const original = readOrder(uid, id)
      if (
        cart(uid).items.length ||
        one("SELECT 1 FROM shared_groups WHERE host=? AND state='staged'", uid)
      )
        fail('CART_BUSY', 'Finish or empty your current cart before preparing this order again.')
      if (!original.items.length) fail('EMPTY', 'This receipt has no items to reorder.')
      for (const d of original.items)
        changeInTx(uid, { dish_id: d.id, quantity: d.quantity, mode: 'set' })
      cart(uid, true)
      return { id }
    })
    return cart(uid)
  })
}

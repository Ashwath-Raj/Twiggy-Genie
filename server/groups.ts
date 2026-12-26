import { mutate, mutationReceipt } from './persistence/mutation-receipts.ts'
import { checkStock } from './inventory.ts'
import { effective, changed } from './policy.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { one, run, all, hash, random, tx, db, user } from './db.ts'
import { fail, line, ticket, edit, rid, did } from './schema.ts'
import { changeInTx, cart, cartRequestKey, type Cart } from './commerce.ts'
import { validate, item, getRestaurant } from './catalogue.ts'
function requirePersonalCart(uid: number) {
  if (one("SELECT 1 FROM shared_groups WHERE host=? AND state='staged'", uid))
    fail('LOCKED', 'Unlock the shared group to change its contributions.')
}
export function invite(uid: number) {
  requirePersonalCart(uid)
  const rid = cart(uid, true).items[0]?.restaurant_id
  if (!rid) fail('EMPTY', 'Add your first dish to start a group order.')
  const key = random()
  run('DELETE FROM invitations WHERE uid=?', uid)
  run('INSERT INTO invitations VALUES(?,?,?,?)', hash(key), uid, Date.now() + 3600000, rid)
  return { key }
}
function resolve(key: string) {
  const r = one<{ uid: number; rid: string }>(
    'SELECT uid,rid FROM invitations WHERE hash=? AND expires>?',
    hash(ticket.parse(key)),
    Date.now(),
  )
  if (!r) fail('EXPIRED', 'Ask the host for a new invitation.', 404)
  return r
}
export const group = (key: string) => getRestaurant(resolve(key).rid)
export function propose(guest: number, body: unknown, requestKey?: string) {
  const { key, ...data } = line.extend({ key: ticket }).parse(body)
  return mutate(guest, 'group:propose', requestKey, { invitation: hash(key), data }, () => {
    const { uid, rid } = resolve(key)
    if (guest === uid) fail('HOST', 'You are the host. Add to your cart directly.')
    const p = effective(guest),
      d = item(data.dish_id, p)
    validate(d, p)
    if (d.price * data.quantity > p.budget)
      fail('PARTICIPANT_BUDGET', 'This suggestion exceeds your current order limit.')
    if (d.restaurant_id !== rid) fail('MIXED', 'Select a dish from the group restaurant.')
    run(
      'INSERT INTO proposals VALUES(?,?,?,?,?)',
      randomUUID(),
      uid,
      guest,
      JSON.stringify(data),
      Date.now() + 3600000,
    )
    return { sent: true }
  })
}
export function inbox(uid: number) {
  return all<{ id: string; body: string }>(
    'SELECT id,body FROM proposals WHERE uid=? AND expires>? LIMIT 30',
    uid,
    Date.now(),
  ).map((r) => {
    const data = line.parse(JSON.parse(r.body))
    return { id: r.id, dish: item(data.dish_id, effective(uid)), quantity: data.quantity }
  })
}
export function decide(uid: number, body: unknown, requestKey?: string) {
  const { id, accept } = z.strictObject({ id: z.uuid(), accept: z.boolean() }).parse(body)
  mutate(uid, 'group:decide', requestKey, { id, accept }, () => {
    const row = one<{ body: string; guest: number }>(
      'DELETE FROM proposals WHERE uid=? AND id=? AND expires>? RETURNING body,guest',
      uid,
      id,
      Date.now(),
    )
    if (!row) fail('EXPIRED', 'Suggestion expired.', 404)
    if (!accept) return { ok: true }
    const data = edit.parse(JSON.parse(row.body)),
      guest = effective(row.guest)
    requirePersonalCart(uid)
    validate(item(data.dish_id, guest), guest)
    const next = changeInTx(uid, data)
    run(
      'INSERT INTO accepted_suggestions VALUES(?,?,?,?) ON CONFLICT(host,guest,did) DO UPDATE SET qty=qty+excluded.qty',
      uid,
      row.guest,
      data.dish_id,
      data.quantity,
    )
    verifySuggestions(uid, next)
    return { ok: true }
  })
  return cart(uid)
}

// Shared baskets stay separate from personal carts until the organizer locks and stages one.
db.exec(`
  CREATE TABLE IF NOT EXISTS accepted_suggestions(
    host INTEGER NOT NULL, guest INTEGER REFERENCES users ON DELETE SET NULL, did TEXT NOT NULL,qty INTEGER NOT NULL,
    UNIQUE(host,guest,did),FOREIGN KEY(host,did) REFERENCES cart(uid,did) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS shared_groups (
    id TEXT PRIMARY KEY, host INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    rid TEXT NOT NULL REFERENCES restaurants, invitation TEXT NOT NULL UNIQUE, expires INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('open','locked','staged','ordered')), created INTEGER NOT NULL,
    order_id TEXT REFERENCES orders
  );
  CREATE TABLE IF NOT EXISTS group_creation_requests (
    uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    digest TEXT NOT NULL, input TEXT NOT NULL,
    gid TEXT NOT NULL REFERENCES shared_groups ON DELETE CASCADE,
    expires INTEGER NOT NULL, PRIMARY KEY(uid,digest)
  );
  CREATE INDEX IF NOT EXISTS group_creation_expiry ON group_creation_requests(expires);
  CREATE UNIQUE INDEX IF NOT EXISTS one_staged_group ON shared_groups(host) WHERE state='staged';
  CREATE TABLE IF NOT EXISTS group_members (
    gid TEXT NOT NULL REFERENCES shared_groups ON DELETE CASCADE,
    uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, budget INTEGER NOT NULL, removed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(gid,uid)
  );
  CREATE TABLE IF NOT EXISTS group_lines (
    gid TEXT NOT NULL, uid INTEGER NOT NULL, did TEXT NOT NULL REFERENCES dishes, qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 100),
    PRIMARY KEY(gid,uid,did), FOREIGN KEY(gid,uid) REFERENCES group_members ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS group_receipts (
    gid TEXT PRIMARY KEY REFERENCES shared_groups ON DELETE CASCADE, body TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS group_allocations (
    order_id TEXT NOT NULL REFERENCES orders ON DELETE CASCADE, uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    amount INTEGER NOT NULL, PRIMARY KEY(order_id,uid)
  );
`)

type SharedGroup = {
  id: string
  host: number
  rid: string
  expires: number
  state: 'open' | 'locked' | 'staged' | 'ordered'
  order_id: string | null
}
type Member = { uid: number; budget: number }
type GroupLine = { uid: number; did: string; qty: number }
export const groupBudget = z.int().min(1).max(1000000)
export const createGroupInput = z.strictObject({ restaurant_id: rid, budget: groupBudget })
export const joinGroupInput = z.strictObject({ key: ticket, budget: groupBudget })
function access(uid: number, id: string, organizer = false) {
  const row = one<SharedGroup>(
    'SELECT g.* FROM shared_groups g JOIN group_members m ON m.gid=g.id WHERE g.id=? AND m.uid=? AND m.removed=0',
    z.uuid().parse(id),
    uid,
  )
  if (!row) fail('NOT_FOUND', 'Group unavailable.', 404)
  if (organizer && row.host !== uid) fail('HOST_ONLY', 'Only the organizer can do that.', 403)
  return row
}
function requireOpen(g: SharedGroup) {
  if (g.state !== 'open')
    fail('LOCKED', 'The organizer must unlock this group before it can be edited.')
}
const linesFor = (gid: string) =>
  all<GroupLine>('SELECT uid,did,qty FROM group_lines WHERE gid=? ORDER BY uid,did', gid)
const membersFor = (gid: string) =>
  all<Member>('SELECT uid,budget FROM group_members WHERE gid=? AND removed=0 ORDER BY uid', gid)
function checkedLines(g: SharedGroup) {
  const host = effective(g.host)
  const lines = linesFor(g.id)
  const quantities = new Map<string, number>()
  let total = 0
  for (const m of membersFor(g.id)) {
    const guest = effective(m.uid)
    let spend = 0
    for (const l of lines.filter((l) => l.uid === m.uid)) {
      const d = item(l.did, guest)
      if (d.restaurant_id !== g.rid) fail('MIXED', 'Choose a dish from this group restaurant.')
      try {
        validate(d, guest)
      } catch {
        fail(
          'PARTICIPANT_LIMIT',
          'A contribution conflicts with its participant’s current restrictions or availability.',
        )
      }
      validate(item(l.did, host), host)
      spend += d.price * l.qty
      const aggregate = (quantities.get(l.did) ?? 0) + l.qty
      quantities.set(l.did, aggregate)
      checkStock(l.did, aggregate)
      if (aggregate > 100) fail('QUANTITY', 'A group can order up to 100 of each dish.')
    }
    if (spend > Math.min(m.budget, guest.budget))
      fail('PARTICIPANT_BUDGET', 'A participant would exceed their budget.')
    total += spend
  }
  if (total > host.budget) fail('BUDGET', 'The combined total exceeds the organizer’s order limit.')
  return quantities
}
type GroupDetail = {
  id: string
  restaurant: ReturnType<typeof getRestaurant>
  state: SharedGroup['state']
  organizer: number
  self: number
  order_id: string | null
  participants: { id: number; name: string; budget: number; total: number }[]
  lines: {
    participant: number
    dish_id: string
    name: string
    price: number
    quantity: number
    subtotal: number
  }[]
  total: number
}
export function sharedGroup(uid: number, id: string): GroupDetail {
  const g = access(uid, id)
  const snapshot = one<{ body: string }>('SELECT body FROM group_receipts WHERE gid=?', id)
  if (snapshot) return { ...(JSON.parse(snapshot.body) as GroupDetail), self: uid }
  const members = membersFor(id),
    host = effective(uid)
  const lines = linesFor(id).map((l) => {
    const d = item(l.did, host)
    return {
      participant: l.uid,
      dish_id: l.did,
      name: d.name,
      price: d.price,
      quantity: l.qty,
      subtotal: d.price * l.qty,
    }
  })
  return {
    id: g.id,
    restaurant: getRestaurant(g.rid),
    state: g.state,
    organizer: g.host,
    self: uid,
    order_id: g.order_id,
    participants: members.map((m) => ({
      id: m.uid,
      name: user(m.uid).name,
      budget: m.budget,
      total: lines.filter((l) => l.participant === m.uid).reduce((sum, l) => sum + l.subtotal, 0),
    })),
    lines,
    total: lines.reduce((sum, l) => sum + l.subtotal, 0),
  }
}
export function createShared(uid: number, body: unknown, idempotencyKey?: string) {
  const input = createGroupInput.parse(body)
  const digest =
    idempotencyKey === undefined ? undefined : hash(cartRequestKey.parse(idempotencyKey))
  return tx(() => {
    const now = Date.now()
    const expires = now + 86400000
    const signature = hash(JSON.stringify(input))
    if (digest) {
      run('DELETE FROM group_creation_requests WHERE expires<=?', now)
      const prior = one<{ input: string; gid: string }>(
        'SELECT input,gid FROM group_creation_requests WHERE uid=? AND digest=?',
        uid,
        digest,
      )
      if (prior) {
        if (prior.input !== signature)
          fail('IDEMPOTENCY_CONFLICT', 'Use a new key for a different group request.')
        return { group: sharedGroup(uid, prior.gid), replayed: true }
      }
    }
    const restaurant = getRestaurant(input.restaurant_id)
    if (restaurant.city !== effective(uid).city || !restaurant.is_open)
      fail('RESTAURANT', 'Select an open restaurant in your delivery city.')
    const key = random()
    const id = randomUUID()
    run(
      "INSERT INTO shared_groups(id,host,rid,invitation,expires,state,created) VALUES(?,?,?,?,?,'open',?)",
      id,
      uid,
      restaurant.id,
      hash(key),
      expires,
      now,
    )
    run('INSERT INTO group_members(gid,uid,budget) VALUES(?,?,?)', id, uid, input.budget)
    if (digest)
      run(
        'INSERT INTO group_creation_requests VALUES(?,?,?,?,?)',
        uid,
        digest,
        signature,
        id,
        expires,
      )
    return { group: sharedGroup(uid, id), key }
  })
}
export function joinShared(uid: number, body: unknown, requestKey?: string) {
  const { key, budget } = joinGroupInput.parse(body)
  return tx(() => {
    const { group } = mutationReceipt(uid, 'group:join', requestKey, { key, budget }, () => {
      const g = one<SharedGroup>(
        'SELECT * FROM shared_groups WHERE invitation=? AND expires>?',
        hash(key),
        Date.now(),
      )
      if (!g) fail('EXPIRED', 'This invitation has expired or is invalid.', 404)
      requireOpen(g)
      if (getRestaurant(g.rid).city !== effective(uid).city)
        fail('CITY', 'This group orders from another city.')
      const prior = one<{ removed: number }>(
        'SELECT removed FROM group_members WHERE gid=? AND uid=?',
        g.id,
        uid,
      )
      if (prior?.removed) fail('REMOVED', 'The organizer has removed this participant.', 403)
      if (!prior) run('INSERT INTO group_members(gid,uid,budget) VALUES(?,?,?)', g.id, uid, budget)
      return { group: g.id }
    })
    return sharedGroup(uid, group)
  })
}
export function sharedGroups(uid: number) {
  return all<{ id: string; state: string; rid: string }>(
    'SELECT g.id,g.state,g.rid FROM group_members m JOIN shared_groups g ON g.id=m.gid WHERE m.uid=? AND m.removed=0 ORDER BY g.created DESC',
    uid,
  ).map((g) => ({ ...g, restaurant: getRestaurant(g.rid).name }))
}
const actionInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('line'), dish_id: did, quantity: z.int().min(0).max(100) }),
  z.strictObject({ action: z.literal('budget'), budget: groupBudget }),
  z.strictObject({ action: z.literal('remove'), participant: z.int().positive() }),
  z.strictObject({ action: z.enum(['lock', 'unlock', 'stage', 'renew-invitation']) }),
])
export function changeShared(uid: number, id: string, body: unknown, requestKey?: string) {
  const a = actionInput.parse(body)
  return tx(() => {
    const g = access(uid, id, a.action !== 'line' && a.action !== 'budget')
    let invitation: string | undefined
    mutationReceipt(uid, 'group:change', requestKey, { id, ...a }, () => {
      if (a.action === 'unlock') {
        if (g.state !== 'locked' && g.state !== 'staged')
          fail('STATE', 'Only a locked group can be unlocked.')
        if (g.state === 'staged') {
          // Stage starts with an empty cart. Undo only this group's lines; reject if personal edits changed them.
          verifyGroupBasket(g, cart(uid))
          run('DELETE FROM cart WHERE uid=?', uid)
          changed(uid)
        }
        run("UPDATE shared_groups SET state='open' WHERE id=?", id)
      } else if (a.action === 'stage') {
        if (g.state !== 'locked') fail('STATE', 'Lock this group before preparing checkout.')
        if (
          cart(uid).items.length ||
          one("SELECT 1 FROM shared_groups WHERE state='staged' AND host=?", uid)
        )
          fail('CART_BUSY', 'Finish or empty your personal cart before preparing group checkout.')
        for (const [dish_id, quantity] of checkedLines(g))
          changeInTx(uid, { dish_id, quantity, mode: 'add' })
        run("UPDATE shared_groups SET state='staged' WHERE id=?", id)
      } else {
        requireOpen(g)
        if (a.action === 'lock') {
          if (!checkedLines(g).size) fail('EMPTY', 'Add a contribution before locking.')
          run("UPDATE shared_groups SET state='locked' WHERE id=?", id)
        } else if (a.action === 'remove') {
          if (a.participant === g.host) fail('HOST', 'The organizer must stay in the group.')
          if (
            !run(
              'UPDATE group_members SET removed=1 WHERE gid=? AND uid=? AND removed=0',
              id,
              a.participant,
            ).changes
          )
            fail('NOT_FOUND', 'Participant unavailable.', 404)
          run('DELETE FROM group_lines WHERE gid=? AND uid=?', id, a.participant)
        } else if (a.action === 'budget') {
          run('UPDATE group_members SET budget=? WHERE gid=? AND uid=?', a.budget, id, uid)
          checkedLines(g)
        } else if (a.action === 'line') {
          if (a.quantity) {
            run(
              'INSERT INTO group_lines VALUES(?,?,?,?) ON CONFLICT(gid,uid,did) DO UPDATE SET qty=excluded.qty',
              id,
              uid,
              a.dish_id,
              a.quantity,
            )
            checkedLines(g)
          } else run('DELETE FROM group_lines WHERE gid=? AND uid=? AND did=?', id, uid, a.dish_id)
        } else if (a.action === 'renew-invitation') {
          invitation = random()
          run(
            'UPDATE shared_groups SET invitation=?, expires=? WHERE id=?',
            hash(invitation),
            Date.now() + 86400000,
            id,
          )
        }
      }
      return { ok: true }
    })
    return { group: sharedGroup(uid, id), key: invitation }
  })
}
function verifyGroupBasket(g: SharedGroup, c: Cart) {
  const qty = new Map<string, number>()
  for (const l of linesFor(g.id)) qty.set(l.did, (qty.get(l.did) ?? 0) + l.qty)
  if (qty.size !== c.items.length || c.items.some((d) => qty.get(d.id) !== d.quantity))
    fail(
      'GROUP_CHANGED',
      'The cart differs from the locked group. Restore the group quantities or discard the staged group.',
    )
}
function suggestions(uid: number) {
  return all<{ guest: number | null; did: string; qty: number }>(
    'SELECT guest,did,qty FROM accepted_suggestions WHERE host=?',
    uid,
  )
}
export function hasSuggestions(uid: number) {
  return !!one('SELECT 1 FROM accepted_suggestions WHERE host=?', uid)
}
function verifySuggestions(uid: number, c: Cart) {
  const counts = new Map<string, number>(),
    totals = new Map<number, number>()
  for (const l of suggestions(uid)) {
    if (l.guest === null)
      fail(
        'PARTICIPANT_LIMIT',
        'A contributing account expired. Remove its suggested dish before checkout.',
      )
    const p = effective(l.guest),
      d = item(l.did, p)
    try {
      validate(d, p)
    } catch {
      fail(
        'PARTICIPANT_LIMIT',
        'An accepted suggestion conflicts with its participant’s current restrictions or availability. Remove that dish before checkout.',
      )
    }
    const qty = (counts.get(l.did) ?? 0) + l.qty
    counts.set(l.did, qty)
    if (qty > (c.items.find((x) => x.id === l.did)?.quantity ?? 0))
      fail(
        'GROUP_CHANGED',
        'The cart contains fewer units than the accepted suggestions. Restore the quantity or remove the dish.',
      )
    const amount = (totals.get(l.guest) ?? 0) + l.qty * d.price
    totals.set(l.guest, amount)
    if (amount > p.budget)
      fail('PARTICIPANT_BUDGET', 'A contributor would exceed their current budget.')
  }
}
export function verifyGroupCheckout(uid: number, c: Cart) {
  verifySuggestions(uid, c)
  const g = one<SharedGroup>("SELECT * FROM shared_groups WHERE host=? AND state='staged'", uid)
  if (g) {
    verifyGroupBasket(g, c)
    checkedLines(g)
  }
}
// Discarding explicitly clears the staged personal cart. This also recovers from profile-driven reconciliation.
export function discardStaged(uid: number, id: string, key?: string) {
  return tx(() => {
    const g = access(uid, id, true)
    mutationReceipt(uid, 'group:discard', key, { id }, () => {
      if (g.state !== 'staged') fail('STATE', 'This group has no staged cart.')
      run('DELETE FROM cart WHERE uid=?', uid)
      changed(uid)
      run("UPDATE shared_groups SET state='open' WHERE id=?", id)
      return { id }
    })
    return sharedGroup(uid, id)
  })
}
export function recordGroupOrder(uid: number, orderId: string) {
  const g = one<SharedGroup>("SELECT * FROM shared_groups WHERE host=? AND state='staged'", uid)
  if (!g) {
    const rows = suggestions(uid)
    if (!rows.length) return
    const stored = one<{ receipt: string }>(
      'SELECT receipt FROM orders WHERE id=? AND uid=?',
      orderId,
      uid,
    )!
    const receipt = JSON.parse(stored.receipt) as Cart
    const shares = new Map<number, number>([[uid, receipt.total]])
    for (const l of rows) {
      const value = l.qty * receipt.items.find((i) => i.id === l.did)!.price
      shares.set(l.guest!, (shares.get(l.guest!) ?? 0) + value)
      shares.set(uid, shares.get(uid)! - value)
    }
    for (const [member, amount] of shares)
      run('INSERT INTO group_allocations VALUES(?,?,?)', orderId, member, amount)
    return
  }
  const detail = sharedGroup(uid, g.id)
  run(
    'INSERT INTO group_receipts VALUES(?,?)',
    g.id,
    JSON.stringify({ ...detail, state: 'ordered', order_id: orderId }),
  )
  for (const m of detail.participants)
    run('INSERT INTO group_allocations VALUES(?,?,?)', orderId, m.id, m.total)
  run("UPDATE shared_groups SET state='ordered',order_id=? WHERE id=?", orderId, g.id)
}

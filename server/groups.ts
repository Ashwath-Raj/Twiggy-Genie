import { effective } from './policy.ts'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { one, run, all, hash, random, tx } from './db.ts'
import { fail, line, ticket, edit } from './schema.ts'
import { changeInTx, cart } from './commerce.ts'
import { validate, item, getRestaurant } from './catalogue.ts'
export function invite(uid: number) {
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
export function propose(guest: number, body: unknown) {
  const { key, ...data } = line.extend({ key: ticket }).parse(body)
  const { uid, rid } = resolve(key)
  if (guest === uid) fail('HOST', 'You are the host. Add to your cart directly.')
  const p = effective(guest),
    d = item(data.dish_id, p)
  validate(d, p)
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
export function decide(uid: number, body: unknown) {
  const { id, accept } = z.strictObject({ id: z.uuid(), accept: z.boolean() }).parse(body)
  return tx(() => {
    const row = one<{ body: string; guest: number }>(
      'DELETE FROM proposals WHERE uid=? AND id=? AND expires>? RETURNING body,guest',
      uid,
      id,
      Date.now(),
    )
    if (!row) fail('EXPIRED', 'Suggestion expired.', 404)
    if (!accept) return cart(uid)
    const data = edit.parse(JSON.parse(row.body)),
      guest = effective(row.guest)
    validate(item(data.dish_id, guest), guest)
    return changeInTx(uid, data)
  })
}

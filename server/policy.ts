import { dietary } from './diet-definitions.ts'
export { dietary }
import { z } from 'zod'
import { all, db, one, run, tx, user } from './db.ts'
import { evidence, type FoodEvidence } from './food-knowledge.ts'
import { mutationReceipt } from './persistence/mutation-receipts.ts'
import { allergens, diet, fail, type Profile, type Dish, type Filters } from './schema.ts'

const schema = z.strictObject({
  diet: diet.optional(),
  allergens: z.array(allergens).default([]),
  budget: z.number().nonnegative().optional(),
  perItemPrice: z.number().nonnegative().optional(),
  unresolved: z.boolean().optional(),
})
export type Restrictions = z.infer<typeof schema>
export type Policy = Profile & { unresolved?: boolean; perItemPrice?: number }
// Preserve the shopper's history, but never reuse selections or approvals across orders.
export function clearOrderContext(uid: number) {
  run(
    "UPDATE dialogue SET state=json_object('turns',COALESCE(json_extract(state,'$.turns'),json('[]')),'filters',json('{}'),'choices',json('[]')) WHERE uid=?",
    uid,
  )
}

export function changed(uid: number) {
  run('UPDATE users SET version=version+1 WHERE id=?', uid)
  run('DELETE FROM confirmations WHERE uid=?', uid)
}

export function restrictions(uid: number): Restrictions {
  const s = one<{ body: string }>('SELECT body FROM order_policy WHERE uid=?', uid)
  return schema.parse(s ? JSON.parse(s.body) : {})
}
const order = ['nonveg', 'eggetarian', 'veg', 'jain']
export function combine(a: Restrictions, b: Restrictions): Restrictions {
  const d = order.indexOf(a.diet ?? '') >= order.indexOf(b.diet ?? '') ? a.diet : b.diet
  return schema.parse({
    ...(d ? { diet: d } : {}),
    allergens: [...new Set([...a.allergens, ...b.allergens])].sort(),
    ...(a.budget !== undefined || b.budget !== undefined
      ? { budget: Math.min(a.budget ?? Infinity, b.budget ?? Infinity) }
      : {}),
    ...(a.perItemPrice !== undefined || b.perItemPrice !== undefined
      ? { perItemPrice: Math.min(a.perItemPrice ?? Infinity, b.perItemPrice ?? Infinity) }
      : {}),
    ...(a.unresolved || b.unresolved ? { unresolved: true } : {}),
  })
}
export function effective(uid: number): Policy {
  const p = user(uid)
  return { ...p, ...combine(p, restrictions(uid)) }
}
export function tightenInTx(uid: number, extra: Restrictions) {
  const prior = restrictions(uid)
  const next = combine(prior, extra)
  if (JSON.stringify(prior) !== JSON.stringify(next)) {
    run('INSERT OR REPLACE INTO order_policy(uid,body) VALUES(?,?)', uid, JSON.stringify(next))
    changed(uid)
  }
  return next
}
// Commit explicit chat declarations even if a subsequent cart edit fails.
export function tighten(uid: number, extra: Restrictions) {
  return tx(() => tightenInTx(uid, extra))
}
export function endOrder(uid: number, version: number, key?: string) {
  return tx(() =>
    mutationReceipt(uid, 'order-policy:reset', key, { version }, () => {
      if (!one('SELECT 1 FROM users WHERE id=? AND version=?', uid, version))
        fail('STALE', 'Your cart changed. Refresh it first.')
      if (one('SELECT 1 FROM cart WHERE uid=?', uid))
        fail('NOT_EMPTY', 'Empty the cart before ending this order.')
      run('DELETE FROM order_policy WHERE uid=?', uid)
      clearOrderContext(uid)
      run('DELETE FROM invitations WHERE uid=?', uid)
      run('DELETE FROM proposals WHERE uid=?', uid)
      changed(uid)
      return { ok: true }
    }),
  )
}

const metadata = z.object({
  allergens: z.array(allergens),
  veg_type: z.enum(['veg', 'egg', 'nonveg']),
  jain_friendly: z.boolean(),
  allergens_complete: z.literal(true).optional(),
})
export function exclusion(d: Dish, p: Policy, f: Filters = {}, knowledge?: FoodEvidence) {
  if (p.unresolved)
    return 'Ingredient information is insufficient for this restriction. End the empty order to reset its limits.'
  if (
    !metadata.safeParse(d).success ||
    'ingredients' in d ||
    Object.keys(d).some(
      (key) =>
        key !== 'allergens' &&
        key !== 'allergens_complete' &&
        /allerg|cross.?contact|ingredients?|may.?contain/i.test(key),
    )
  )
    return 'Ingredient, diet or allergen information is incomplete. Choose another dish.'
  if (!dietary(d, p.diet) || (f.diet && !dietary(d, f.diet)))
    return 'This dish conflicts with your diet.'
  const avoid = [...p.allergens, ...(f.exclude_allergens ?? [])]
  const clash =
    d.allergens.find((a) => avoid.includes(a)) ??
    (d.veg_type === 'egg' && avoid.includes('egg') ? 'egg' : undefined)
  if (clash) return 'This dish lists ' + clash.replace('_', ' ') + '.'
  if (p.diet === 'veg' || p.diet === 'jain' || f.diet === 'veg' || f.diet === 'jain') {
    const data = knowledge ?? evidence(d)
    if (
      data.state === 'reviewed' &&
      [...data.declared, ...data.assessments.filter((a) => a.state === 'present')].some(
        (a) => a.allergen === 'egg',
      )
    )
      return 'Reviewed recipe evidence lists egg, which conflicts with your diet.'
  }
  if (avoid.length) {
    const data = knowledge ?? evidence(d)
    if (data.state === 'menu_only' && process.env.FOOD_KNOWLEDGE_REQUIRE_REVIEWED === '1')
      return 'Reviewed recipe and kitchen evidence are required for your allergen restrictions.'
    if (data.state === 'stale')
      return 'Recipe or kitchen evidence is out of date. Choose another dish.'
    if (data.state === 'reviewed') {
      const named = [
        ...data.declared,
        ...data.assessments.filter((a) => a.state === 'present'),
      ].find((a) => avoid.includes(a.allergen))
      if (named) return 'Reviewed food evidence lists ' + named.allergen.replace('_', ' ') + '.'
      for (const allergen of new Set(avoid)) {
        const cross = data.crossContact.find((a) => a.allergen === allergen)
        if (cross?.state === 'possible')
          return 'Kitchen evidence lists possible ' + allergen.replace('_', ' ') + ' cross-contact.'
        if (
          !data.revision.complete ||
          !data.ingredients.every((i) =>
            data.assessments.some(
              (a) => a.ingredient === i.id && a.allergen === allergen && a.state === 'absent',
            ),
          )
        )
          return 'Recipe evidence cannot confirm whether this dish meets your allergen restrictions.'
        if (!cross)
          return 'Kitchen cross-contact is undocumented for ' + allergen.replace('_', ' ') + '.'
      }
    }
  }
  if (p.dislikes.some((t) => d.name.toLowerCase().includes(t.toLowerCase())))
    return 'This dish matches a saved dislike.'
  if (p.perItemPrice !== undefined && d.price > p.perItemPrice)
    return 'This dish exceeds your ₹' + p.perItemPrice + ' per-item limit.'
}

// Upgrade pre-policy databases once. Old tickets have no authenticated session binding.
tx(() => {
  if (one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='order_policy'")) return
  db.exec(
    'CREATE TABLE order_policy(uid INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE,body TEXT NOT NULL); ALTER TABLE confirmations ADD COLUMN session TEXT REFERENCES sessions(hash) ON DELETE CASCADE; ALTER TABLE confirmations ADD COLUMN issued INTEGER; DELETE FROM confirmations;',
  )
  for (const { uid, state } of all<{ uid: number; state: string }>(
    'SELECT uid,state FROM dialogue',
  )) {
    const s = JSON.parse(state)
    const f = s.filters ?? {}
    const policy = schema.parse({
      diet: f.diet,
      allergens: f.exclude_allergens ?? [],
      budget: f.max_price,
    })
    run('INSERT INTO order_policy VALUES(?,?)', uid, JSON.stringify(policy))
    delete s.approval
    delete s.cancelId
    run('UPDATE dialogue SET state=? WHERE uid=?', JSON.stringify(s), uid)
    changed(uid)
  }
})

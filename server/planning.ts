import { safePreferenceText } from './security/redaction.ts'
import { plannedPurchases, quotePlannedPurchase } from './planning/planned-purchases.ts'
import { mutationReceipt } from './persistence/mutation-receipts.ts'
import {
  backtestSpending,
  estimateSpending,
  spendingCalibration,
} from './planning/spending-forecast.ts'
import { acknowledgeReminder, reminderInbox } from './planning/reminder-inbox.ts'
import { rememberEpisode } from './preferences/episodes.ts'
import { checkStock, stock } from './inventory.ts'
import { restaurantSimulation } from './simulation/simulation-events.ts'
import { serviceStatus } from './opening-hours.ts'
import { familyName } from './retrieval-ontology.ts'
import { contextMatch, type Meal } from './preferences/recommendation-context.ts'
import { optimizeMeals } from './planning/plan-optimizer.ts'
import type { Express } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { all, db, hash, one, run, tx } from './db.ts'
import { allergens, diet, did, fail } from './schema.ts'
import { combine, effective, tightenInTx, type Restrictions } from './policy.ts'
import { getRestaurantConfig, item, search, validate, type Item } from './catalogue.ts'
import { cart, cartRequestKey, changeInTx, type Cart } from './commerce.ts'
import {
  createShared,
  joinShared,
  sharedGroup,
  sharedGroups,
  changeShared,
  discardStaged,
  hasSuggestions,
} from './groups.ts'

// All supported delivery cities use India Standard Time (UTC+05:30, no daylight-saving changes).
const day = 86400000,
  india = 330 * 60000
const localDate = (ms: number) => new Date(ms + india).toISOString().slice(0, 10)
const dateStart = (date: string) => Date.parse(date + 'T00:00:00+05:30')
const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => Number.isFinite(dateStart(s)) && localDate(dateStart(s)) === s)
const budgetField = z.int().min(1).max(1000000)
const labelField = z.string().trim().min(1).max(90).refine(safePreferenceText)
const maxPlanDays = 14
const maxPlanMeals = maxPlanDays * 4
const slotsField = z
  .array(z.enum(['Breakfast', 'Lunch', 'Snack', 'Dinner']))
  .min(1)
  .max(4)
  .refine((slots) => new Set(slots).size === slots.length)
const mealParticipants = z
  .array(
    z.strictObject({
      name: z.string().trim().min(1).max(40).refine(safePreferenceText),
      diet: diet.default('nonveg'),
      allergens: z.array(allergens).max(7).default([]),
    }),
  )
  .max(12)
  .refine(
    (members) => new Set(members.map(({ name }) => name.toLowerCase())).size === members.length,
    'Give each household member a distinct name.',
  )
export type MealParticipant = z.output<typeof mealParticipants>[number]
const planConstraints = z
  .strictObject({
    portions: z.int().min(1).max(100).optional(),
    maxPrep: z.int().min(1).max(240).optional(),
    maxRepeats: z.int().min(1).max(maxPlanMeals).optional(),
    participants: mealParticipants.optional(),
  })
  .refine(
    (input) => input.portions === undefined || input.portions >= (input.participants?.length ?? 0),
    'Provide at least one portion for each household member.',
  )
export const generatePlanInput = z.strictObject({
  name: labelField,
  start: dateField,
  days: z.int().min(1).max(maxPlanDays),
  meals: slotsField,
  budget: budgetField,
  constraints: planConstraints.optional(),
})
type Slot = { date: string; meal: string; dish_id: string; quantity?: number; plannedCost?: number }
type Plan = {
  id: string
  name: string
  start: string
  days: number
  meals: string[]
  budget: number
  slots: Slot[]
  constraints?: z.infer<typeof planConstraints>
  minimum?: number
}
type Reminder = {
  id: string
  label: string
  did: string
  quantity: number
  due: number
  repeat: 'once' | 'daily' | 'weekly'
  status: 'active' | 'prepared' | 'dismissed'
}
type Settings = { enabled: boolean; quietStart: number; quietEnd: number; browserAlerts?: boolean }

db.exec(`
  CREATE TABLE IF NOT EXISTS meal_plans(id TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, body TEXT NOT NULL, created INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS plans_owner ON meal_plans(uid,created);
  CREATE TABLE IF NOT EXISTS plan_requests(
    uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    digest TEXT NOT NULL, body_hash TEXT NOT NULL, plan TEXT NOT NULL, expires INTEGER NOT NULL,
    PRIMARY KEY(uid,digest)
  );
  CREATE INDEX IF NOT EXISTS plan_requests_expiry ON plan_requests(expires);

  CREATE TABLE IF NOT EXISTS draft_reminders(id TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    label TEXT NOT NULL,did TEXT NOT NULL REFERENCES dishes,quantity INTEGER NOT NULL,due INTEGER NOT NULL,repeat TEXT NOT NULL,status TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS reminders_due ON draft_reminders(uid,status,due);
  CREATE INDEX IF NOT EXISTS active_reminders_by_time ON draft_reminders(due,id) WHERE status='active';
  CREATE TABLE IF NOT EXISTS reminder_baskets(id TEXT PRIMARY KEY REFERENCES draft_reminders ON DELETE CASCADE, body TEXT NOT NULL, cadence INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS reminder_settings(uid INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE,body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS spending_targets(uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, period TEXT NOT NULL, amount INTEGER NOT NULL, PRIMARY KEY(uid,period));
`)

function getPlan(uid: number, id: string) {
  const row = one<{ body: string }>(
    'SELECT body FROM meal_plans WHERE uid=? AND id=?',
    uid,
    z.uuid().parse(id),
  )
  if (!row) fail('NOT_FOUND', 'Plan unavailable.', 404)
  return JSON.parse(row.body) as Plan
}
function save(uid: number, p: Plan) {
  run(
    'INSERT INTO meal_plans VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body',
    p.id,
    uid,
    JSON.stringify(p),
    Date.now(),
  )
}
const mealMinute: Record<string, number> = { Breakfast: 480, Lunch: 750, Snack: 960, Dinner: 1140 }
const slotTime = (slot: Pick<Slot, 'date' | 'meal'>) =>
  dateStart(slot.date) + mealMinute[slot.meal] * 60_000
const quantityOf = (slot: Slot) => slot.quantity ?? 1
function pickupPrep(dish: Item) {
  return dish.prep_minutes + restaurantSimulation(dish.restaurant_id).preparation
}
function planRestrictions(constraints: Plan['constraints']): Restrictions | undefined {
  if (!constraints?.participants?.length) return
  return constraints.participants.reduce<Restrictions>(
    (limits, member) => combine(limits, member),
    { allergens: [] },
  )
}
function planLimits(limits: ReturnType<typeof effective>, constraints: Plan['constraints']) {
  const extra = planRestrictions(constraints)
  return extra ? { ...limits, ...combine(limits, extra) } : limits
}
function validatePlanned(dish: Item, limits: ReturnType<typeof effective>, plan: Plan, slot: Slot) {
  const status = serviceStatus(getRestaurantConfig(dish.restaurant_id), slotTime(slot))
  validate(
    { ...dish, is_open: status.open, closed_reason: status.reason },
    planLimits(limits, plan.constraints),
  )
  checkStock(dish.id, quantityOf(slot))
  if (dish.price * quantityOf(slot) > limits.budget)
    fail('BUDGET', 'Over your current order limit for this quantity.')
  if (pickupPrep(dish) > (plan.constraints?.maxPrep ?? Infinity))
    fail('PREPARATION', 'The current preparation estimate exceeds the plan limit.')
}
function describe(uid: number, p: Plan) {
  const limits = effective(uid)
  const slots = p.slots.map(({ plannedCost: _plannedCost, ...s }) => {
    const dish = item(s.dish_id, limits)
    let blocked: string | undefined
    try {
      validatePlanned(dish, limits, p, s)
    } catch (e) {
      blocked = (e as Error).message
    }
    return { ...s, quantity: quantityOf(s), cost: dish.price * quantityOf(s), dish, blocked }
  })
  return {
    ...p,
    slots,
    total: slots.reduce((sum, slot) => sum + slot.cost, 0),
    perMeal: Math.floor(p.budget / p.slots.length),
  }
}
function createPlan(uid: number, input: z.infer<typeof generatePlanInput>) {
  const limits = planLimits(effective(uid), input.constraints)
  const quantity = input.constraints?.portions ?? (input.constraints?.participants?.length || 1)
  const familyLimit = input.constraints?.maxRepeats ?? input.days * input.meals.length
  const maxPrice = Math.floor(Math.min(input.budget, limits.budget) / quantity)
  if (!maxPrice) fail('NO_MEALS', 'Increase the budget for this portion count, or reduce portions.')
  const { dishes, restaurants } = search(
    uid,
    {
      max_price: maxPrice,
      diet: limits.diet,
      exclude_allergens: limits.allergens,
      max_prep: input.constraints?.maxPrep,
      open_only: false,
      sort: 'recommended',
    },
    Infinity,
  )
  const configs = new Map(restaurants.map(({ id }) => [id, getRestaurantConfig(id)]))
  const pool = dishes.filter((dish) => {
    const inventory = stock(dish.id)
    return (
      !inventory || (inventory.enabled && (inventory.units === null || inventory.units >= quantity))
    )
  })
  const preferenceRank = new Map(pool.map((dish, index) => [dish.id, index]))
  const schedule = Array.from({ length: input.days }, (_, index) =>
    input.meals.map((meal) => ({ date: localDate(dateStart(input.start) + index * day), meal })),
  ).flat()
  const options = schedule.map((slot) => {
    const time = slotTime(slot)
    const open = new Set(
      [...configs.values()].filter((r) => serviceStatus(r, time).open).map((r) => r.id),
    )
    return pool
      .filter((dish) => open.has(dish.restaurant_id))
      .map((dish) => ({
        value: dish.id,
        family: familyName(dish.name),
        cuisine: dish.cuisine,
        cost: dish.price * quantity,
        score:
          2 * (1 - preferenceRank.get(dish.id)! / pool.length) +
          contextMatch(
            dish,
            slot.meal.toLowerCase() as Meal,
            quantity > 1 ? 'family' : 'everyday',
          ).reduce((sum, signal) => sum + signal.weight, 0),
      }))
  })
  const { minimum, selected } = optimizeMeals(options, familyLimit, input.budget)
  if (!selected)
    fail(
      'NO_MEALS',
      minimum === null
        ? input.constraints?.participants?.length
          ? 'No shared dish meets every household restriction for this schedule. Try another meal time, a higher budget or more repeats.'
          : 'No schedule meets your limits. Try a different meal time, fewer portions, a higher preparation limit, or more repeats.'
        : 'The least expensive eligible plan costs ₹' +
            minimum +
            '. Increase the budget or reduce meals or portions.',
    )
  const p: Plan = {
    ...input,
    id: randomUUID(),
    slots: schedule.map((slot, i) => ({
      ...slot,
      dish_id: selected[i].value,
      quantity,
      plannedCost: selected[i].cost,
    })),
    minimum: minimum!,
  }
  save(uid, p)
  rememberEpisode(uid, 'plan created', p.id, p.days + '-day meal plan')
  return p
}
export function generatePlanInTransaction(uid: number, body: unknown, key?: string) {
  const input = generatePlanInput.parse(body)
  const digest = key === undefined ? undefined : hash(cartRequestKey.parse(key))
  if (!digest) return createPlan(uid, input)
  const now = Date.now()
  const signature = hash(JSON.stringify(input))
  run('DELETE FROM plan_requests WHERE expires<=?', now)
  const prior = one<{ body_hash: string; plan: string }>(
    'SELECT body_hash,plan FROM plan_requests WHERE uid=? AND digest=?',
    uid,
    digest,
  )
  if (prior) {
    if (prior.body_hash !== signature)
      fail('IDEMPOTENCY_CONFLICT', 'Use a new key for a different plan request.')
    return getPlan(uid, prior.plan)
  }
  const created = createPlan(uid, input)
  run('INSERT INTO plan_requests VALUES(?,?,?,?,?)', uid, digest, signature, created.id, now + day)
  return created
}
export function generatePlan(uid: number, body: unknown, key?: string) {
  const plan = tx(() => generatePlanInTransaction(uid, body, key))
  return describe(uid, plan)
}
export function planWriteReceipt(uid: number, key: string) {
  const row = one<{ id: string; body: string }>(
    `SELECT p.id,p.body FROM plan_requests r JOIN meal_plans p ON p.id=r.plan AND p.uid=r.uid
      WHERE r.uid=? AND r.digest=? AND r.expires>?`,
    uid,
    hash(cartRequestKey.parse(key)),
    Date.now(),
  )
  return row ? { id: row.id, name: (JSON.parse(row.body) as Plan).name } : null
}
const slotIndex = z
  .int()
  .nonnegative()
  .max(maxPlanMeals - 1)
function slotAt(p: Plan, i: number) {
  if (!p.slots[i]) fail('NOT_FOUND', 'Meal unavailable.', 404)
  return p.slots[i]
}
type DraftLine = { dish_id: string; quantity: number }
function stageLines(uid: number, lines: DraftLine[], extra?: Restrictions) {
  if (
    cart(uid).items.length ||
    one("SELECT 1 FROM shared_groups WHERE host=? AND state='staged'", uid)
  )
    fail('CART_BUSY', 'Finish your current cart before opening a separate meal draft.')
  if (extra) tightenInTx(uid, extra)
  let next = cart(uid)
  for (const l of lines) next = changeInTx(uid, { ...l, mode: 'add' })
  return next
}
function substitutionLimits(uid: number, p: Plan, index: number) {
  const slot = slotAt(p, index)
  const limits = effective(uid)
  const count = new Map<string, number>()
  let used = 0
  for (const [i, line] of p.slots.entries()) {
    if (i === index) continue
    const dish = item(line.dish_id, limits)
    const family = familyName(dish.name)
    count.set(family, (count.get(family) ?? 0) + 1)
    used += dish.price * quantityOf(line)
  }
  return { slot, limits, count, max: Math.floor((p.budget - used) / quantityOf(slot)) }
}
function options(uid: number, p: Plan, index: number) {
  const { slot, limits, count, max } = substitutionLimits(uid, p, index)
  if (max <= 0) return []
  return search(
    uid,
    { max_price: max, max_prep: p.constraints?.maxPrep, open_only: false },
    Infinity,
  )
    .dishes.filter((dish) => {
      if (
        dish.id === slot.dish_id ||
        (count.get(familyName(dish.name)) ?? 0) >= (p.constraints?.maxRepeats ?? Infinity)
      )
        return false
      try {
        validatePlanned(dish, limits, p, slot)
        return true
      } catch {
        return false
      }
    })
    .slice(0, 100)
}
const commonSchedule = z.strictObject({
  label: labelField,
  due: z.int().positive(),
  repeat: z.enum(['once', 'daily', 'weekly']),
})
function schedule(uid: number, body: unknown, key?: string) {
  const input = z
    .union([
      commonSchedule.extend({ dish_id: did, quantity: z.int().min(1).max(100).default(1) }),
      commonSchedule.extend({ source: z.literal('plan'), plan_id: z.uuid(), index: slotIndex }),
      commonSchedule.extend({ source: z.literal('cart') }),
      commonSchedule.extend({ source: z.literal('receipt'), order_id: z.uuid() }),
    ])
    .parse(body)
  const { label, due, repeat } = input
  return tx(() =>
    mutationReceipt(uid, 'reminder:create', key, input, () => {
      if (due <= Date.now() || due > Date.now() + 366 * day)
        fail('DATE', 'Choose a time in the coming year.')
      let lines: DraftLine[]
      let extra: Restrictions | undefined
      if ('dish_id' in input) lines = [{ dish_id: input.dish_id, quantity: input.quantity }]
      else if (input.source === 'plan') {
        const plan = getPlan(uid, input.plan_id)
        const slot = slotAt(plan, input.index)
        const limits = effective(uid)
        validatePlanned(item(slot.dish_id, limits), limits, plan, slot)
        if (describe(uid, plan).total > plan.budget)
          fail('BUDGET', 'Prices changed. Review the plan budget before scheduling a meal.')
        extra = planRestrictions(plan.constraints)
        lines = [{ dish_id: slot.dish_id, quantity: quantityOf(slot) }]
      } else {
        let source: Cart
        if (input.source === 'cart') {
          if (
            hasSuggestions(uid) ||
            one("SELECT 1 FROM shared_groups WHERE host=? AND state='staged'", uid)
          )
            fail('GROUP', 'Create a new shared group to repeat a group order.')
          source = cart(uid, true)
        } else {
          const row = one<{ receipt: string }>(
            "SELECT receipt FROM orders WHERE uid=? AND id=? AND status NOT IN ('CANCELLED','REJECTED')",
            uid,
            input.order_id,
          )
          if (!row) fail('NOT_FOUND', 'Completed order unavailable.', 404)
          if (one('SELECT 1 FROM group_allocations WHERE order_id=?', input.order_id))
            fail('GROUP', 'Create a new shared group to repeat a group order.')
          source = JSON.parse(row.receipt)
        }
        lines = source.items.map((l) => ({ dish_id: l.id, quantity: l.quantity }))
      }
      if (!lines.length) fail('EMPTY', 'Add dishes to your cart before scheduling.')
      const baseLimits = effective(uid)
      const limits = extra ? { ...baseLimits, ...combine(baseLimits, extra) } : baseLimits
      const total = lines.reduce((sum, l) => {
        const d = item(l.dish_id, limits)
        validate(d, limits)
        checkStock(l.dish_id, l.quantity)
        return sum + d.price * l.quantity
      }, 0)
      if (total > limits.budget) fail('BUDGET', 'This draft exceeds your current order limit.')
      const id = randomUUID()
      run(
        "INSERT INTO draft_reminders VALUES(?,?,?,?,?,?,?,'active')",
        id,
        uid,
        label,
        lines[0].dish_id,
        lines[0].quantity,
        due,
        repeat,
      )
      run(
        'INSERT INTO reminder_baskets VALUES(?,?,?)',
        id,
        JSON.stringify(extra ? { lines, extra } : lines),
        due,
      )
      return { id }
    }),
  )
}
const settingsField = z.strictObject({
  enabled: z.boolean(),
  browserAlerts: z.boolean().optional(),
  quietStart: z.int().min(0).max(23),
  quietEnd: z.int().min(0).max(23),
})
function preferences(uid: number): Settings {
  const row = one<{ body: string }>('SELECT body FROM reminder_settings WHERE uid=?', uid)
  return row ? JSON.parse(row.body) : { enabled: false, quietStart: 22, quietEnd: 8 }
}
export const reminderBrowserAlerts = (uid: number) => preferences(uid).browserAlerts === true
export function dueReminders(uid: number, now = Date.now()) {
  const p = preferences(uid),
    h = new Date(now + india).getUTCHours()
  const quiet =
    p.quietStart > p.quietEnd
      ? h >= p.quietStart || h < p.quietEnd
      : h >= p.quietStart && h < p.quietEnd
  if (!p.enabled || quiet) return []
  return all<{ id: string; label: string; due: number }>(
    "SELECT id,label,due FROM draft_reminders WHERE uid=? AND status='active' AND due<=? ORDER BY due",
    uid,
    now,
  )
}
function snapshot(r: Reminder) {
  const b = one<{ body: string; cadence: number }>(
    'SELECT body,cadence FROM reminder_baskets WHERE id=?',
    r.id,
  )
  const saved = b
    ? (JSON.parse(b.body) as DraftLine[] | { lines: DraftLine[]; extra: Restrictions })
    : [{ dish_id: r.did, quantity: r.quantity }]
  return {
    ...(Array.isArray(saved) ? { lines: saved, extra: undefined } : saved),
    cadence: b?.cadence ?? r.due,
  }
}
function actOnReminder(uid: number, id: string, body: unknown, key?: string) {
  const { action } = z
    .strictObject({ action: z.enum(['prepare', 'skip', 'cancel', 'snooze']) })
    .parse(body)
  const target = z.uuid().parse(id)
  return tx(() => {
    const result = mutationReceipt(uid, 'reminder:action', key, { target, action }, () => {
      const r = one<Reminder>(
        "SELECT * FROM draft_reminders WHERE uid=? AND id=? AND status='active'",
        uid,
        target,
      )
      if (!r) fail('NOT_FOUND', 'Active reminder unavailable.', 404)
      acknowledgeReminder(uid, r.id, r.due)
      if (action === 'snooze') {
        if (r.due > Date.now()) fail('DATE', 'Only a due reminder can be snoozed.')
        run('UPDATE draft_reminders SET due=? WHERE id=?', Date.now() + 3600000, id)
        return { ok: true }
      }
      let draft: Cart | undefined
      const saved = snapshot(r)
      if (action === 'prepare') {
        draft = stageLines(uid, saved.lines, saved.extra)
        rememberEpisode(uid, 'reminder prepared', r.id, draft.items.map((d) => d.name).join(', '))
      }
      if (action === 'cancel' || r.repeat === 'once') {
        run(
          'UPDATE draft_reminders SET status=? WHERE id=?',
          action === 'prepare' ? 'prepared' : 'dismissed',
          id,
        )
      } else {
        const period = (r.repeat === 'daily' ? 1 : 7) * day
        const elapsed = Math.max(1, Math.floor((Date.now() - saved.cadence) / period) + 1)
        const next = saved.cadence + period * elapsed
        run('UPDATE draft_reminders SET due=? WHERE id=?', next, id)
        run('UPDATE reminder_baskets SET cadence=? WHERE id=?', next, id)
      }
      return { ok: true, staged: draft !== undefined }
    })
    return { ok: result.ok, draft: 'staged' in result && result.staged ? cart(uid) : undefined }
  })
}
type Receipt = {
  total: number
  items: (Pick<Item, 'restaurant' | 'cuisine'> & { subtotal: number; quantity: number })[]
}
export function spending(
  uid: number,
  period: 'day' | 'week' | 'month',
  anchor: string,
  extra = 0,
  now = Date.now(),
) {
  const asOf = dateStart(anchor),
    date = new Date(asOf + india)
  const start =
    period === 'day'
      ? asOf
      : period === 'week'
        ? asOf - ((date.getUTCDay() + 6) % 7) * day
        : Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) - india
  const end =
    period === 'day'
      ? start + day
      : period === 'week'
        ? start + 7 * day
        : Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - india
  const previousStart =
    period === 'day'
      ? start - day
      : period === 'week'
        ? start - 7 * day
        : Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1) - india
  const through = Math.min(end, now + 1)
  const rows = all<{ id: string; receipt: string; created: number; others: number }>(
    `SELECT o.id,o.receipt,o.created,COALESCE((SELECT SUM(a.amount) FROM group_allocations a WHERE a.order_id=o.id AND a.uid<>o.uid),0) others
       FROM orders o WHERE o.uid=? AND o.status NOT IN ('CANCELLED','REJECTED') AND o.created>=? AND o.created<? ORDER BY o.created DESC`,
    uid,
    previousStart,
    through,
  )
  const restaurants = new Map<string, number>(),
    cuisines = new Map<string, number>()
  const meals: {
    order: string
    date: string
    restaurant: string
    total: number
    perItem: number
  }[] = []
  const today = dateStart(localDate(now))
  let total = 0,
    organizerShare = 0,
    spentToday = 0,
    previous = 0,
    previousPersonal = 0
  for (const r of rows) {
    const receipt = JSON.parse(r.receipt) as Receipt
    const ownedShare = Math.max(0, receipt.total - r.others)
    if (r.created < start) {
      previous += receipt.total
      previousPersonal += ownedShare
      continue
    }
    total += receipt.total
    organizerShare += ownedShare
    if (r.created >= today) spentToday += ownedShare
    let qty = 0
    for (const l of receipt.items) {
      restaurants.set(l.restaurant, (restaurants.get(l.restaurant) ?? 0) + l.subtotal)
      cuisines.set(l.cuisine, (cuisines.get(l.cuisine) ?? 0) + l.subtotal)
      qty += l.quantity
    }
    meals.push({
      order: r.id,
      date: localDate(r.created),
      restaurant: receipt.items[0]?.restaurant ?? 'Restaurant',
      total: receipt.total,
      perItem: qty ? Math.round(receipt.total / qty) : 0,
    })
  }
  const allocations = all<{ order_id: string; amount: number; organizer: number; created: number }>(
    "SELECT a.order_id,a.amount,o.uid AS organizer,o.created FROM group_allocations a JOIN orders o ON a.order_id=o.id WHERE a.uid=? AND o.status NOT IN ('CANCELLED','REJECTED') AND o.created>=? AND o.created<? ORDER BY o.created DESC",
    uid,
    start,
    through,
  )
  const personalTotal =
    organizerShare +
    allocations.reduce((sum, row) => sum + (row.organizer === uid ? 0 : row.amount), 0)
  const historical = all<{ day: number; amount: number }>(
    `WITH owned AS (
      SELECT o.created, MAX(0, CAST(json_extract(o.receipt,'$.total') AS INTEGER) -
        COALESCE((SELECT SUM(a.amount) FROM group_allocations a WHERE a.order_id=o.id AND a.uid<>o.uid),0)) amount
      FROM orders o WHERE o.uid=? AND o.status NOT IN ('CANCELLED','REJECTED') AND o.created>=? AND o.created<?
    ), shared AS (
      SELECT o.created,a.amount FROM group_allocations a JOIN orders o ON o.id=a.order_id
      WHERE a.uid=? AND o.uid<>a.uid AND o.status NOT IN ('CANCELLED','REJECTED') AND o.created>=? AND o.created<?
    ), combined AS (SELECT * FROM owned UNION ALL SELECT * FROM shared)
    SELECT CAST((created+?)/? AS INTEGER)*?-? AS day,SUM(amount) AS amount FROM combined GROUP BY day ORDER BY day`,
    uid,
    start - 168 * day,
    Math.min(start, now),
    uid,
    start - 168 * day,
    Math.min(start, now),
    india,
    day,
    day,
    india,
  )
  const created = one<{ created: number }>('SELECT created FROM users WHERE id=?', uid)!.created
  spentToday += allocations.reduce(
    (sum, row) => sum + (row.organizer !== uid && row.created >= today ? row.amount : 0),
    0,
  )
  previousPersonal += one<{ total: number }>(
    "SELECT COALESCE(SUM(a.amount),0) AS total FROM group_allocations a JOIN orders o ON o.id=a.order_id WHERE a.uid=? AND o.uid<>a.uid AND o.status NOT IN ('CANCELLED','REJECTED') AND o.created>=? AND o.created<?",
    uid,
    previousStart,
    Math.min(start, now + 1),
  )!.total
  const projection = estimateSpending({
    start,
    end,
    today,
    accountCreated: created,
    observed: personalTotal,
    observedToday: spentToday,
    history: historical,
  })
  const personalForecast = projection.point
  const futureSlots = all<{ body: string }>('SELECT body FROM meal_plans WHERE uid=?', uid)
    .flatMap(({ body }) => {
      const plan = JSON.parse(body) as Plan
      return plan.slots.map((slot) => ({ plan, slot }))
    })
    .filter(({ slot }) => {
      const time = slotTime(slot)
      return time >= Math.max(start, now) && time < end
    })
  let planned = 0
  let blockedPlans = 0
  const policy = effective(uid)
  for (const { plan, slot } of futureSlots) {
    try {
      const candidate = item(slot.dish_id, policy)
      validatePlanned(candidate, policy, plan, slot)
      planned += candidate.price * quantityOf(slot)
    } catch {
      blockedPlans++
    }
  }
  const target =
    one<{ amount: number }>(
      'SELECT amount FROM spending_targets WHERE uid=? AND period=?',
      uid,
      period,
    )?.amount ?? null
  const breakdown = (map: Map<string, number>) =>
    [...map].sort((a, b) => b[1] - a[1]).map(([name, amount]) => ({ name, amount }))
  return {
    period,
    start: localDate(start),
    end: localDate(end - day),
    total,
    previous,
    personalTotal,
    previousPersonal,
    personalForecast,
    projection,
    forecastBacktest: backtestSpending({
      start,
      end,
      today,
      accountCreated: created,
      history: historical,
    }),
    calibration: spendingCalibration({
      start,
      today,
      accountCreated: created,
      history: historical,
    }),
    planned: { total: planned, slots: futureSlots.length, unavailable: blockedPlans },
    plannedVersusActual: plannedPurchases(uid, start, through),
    scenario: {
      extra,
      total: personalForecast + extra,
      vsTarget: target === null ? null : target - (personalForecast + extra),
    },
    target,
    remaining: target === null ? null : target - personalTotal,
    forecastOver: target === null ? null : Math.max(0, personalForecast - target),
    change: total - previous,
    forecast: personalForecast,
    orders: meals.length,
    average: meals.length ? Math.round(total / meals.length) : 0,
    restaurants: breakdown(restaurants),
    cuisines: breakdown(cuisines),
    meals,
    allocations: allocations.map(({ organizer, ...allocation }) => ({
      ...allocation,
      ownOrder: organizer === uid,
    })),
    contributionTotal: allocations.reduce((sum, l) => sum + l.amount, 0),
  }
}
export function mountPlanning(app: Express) {
  app.get('/api/plans', (_, res) =>
    res.json(
      all<{ body: string }>(
        'SELECT body FROM meal_plans WHERE uid=? ORDER BY created DESC',
        res.locals.uid,
      ).map((r) => describe(res.locals.uid, JSON.parse(r.body))),
    ),
  )
  app.post('/api/plans', (req, res) =>
    res.json(generatePlan(res.locals.uid, req.body, req.get('Idempotency-Key'))),
  )
  app.delete('/api/plans/:id', (req, res) => {
    const uid = res.locals.uid
    const id = z.uuid().parse(req.params.id)
    res.json(
      tx(() =>
        mutationReceipt(uid, 'plan:delete', req.get('Idempotency-Key'), { id }, () => {
          getPlan(uid, id)
          run('DELETE FROM meal_plans WHERE uid=? AND id=?', uid, id)
          return { ok: true }
        }),
      ),
    )
  })
  app.post('/api/plans/:id/reuse', (req, res) => {
    const uid = res.locals.uid
    const { start } = z.strictObject({ start: dateField }).parse(req.body)
    const source = z.uuid().parse(req.params.id)
    const result = tx(() => {
      const { id } = mutationReceipt(
        uid,
        'plan:reuse',
        req.get('Idempotency-Key'),
        { source, start },
        () => {
          const original = getPlan(uid, source)
          const shift = dateStart(start) - dateStart(original.start)
          const copy = {
            ...original,
            id: randomUUID(),
            start,
            slots: original.slots.map((slot) => ({
              ...slot,
              date: localDate(dateStart(slot.date) + shift),
            })),
          }
          const priced = describe(uid, copy)
          if (priced.total > copy.budget || priced.slots.some((slot) => slot.blocked))
            fail(
              'STALE',
              'The plan no longer meets its budget, dietary or availability limits. Review its meals first.',
            )
          copy.slots.forEach((slot, index) => {
            slot.plannedCost = priced.slots[index].cost
          })
          save(uid, copy)
          return { id: copy.id }
        },
      )
      return describe(uid, getPlan(uid, id))
    })
    res.json(result)
  })
  app.get('/api/plans/:id/options/:index', (req, res) =>
    res.json(
      options(
        res.locals.uid,
        getPlan(res.locals.uid, req.params.id),
        slotIndex.parse(Number(req.params.index)),
      ),
    ),
  )
  app.post('/api/plans/:id/substitute', (req, res) => {
    const uid = res.locals.uid
    const id = z.uuid().parse(req.params.id)
    const { index, dish_id } = z.strictObject({ index: slotIndex, dish_id: did }).parse(req.body)
    res.json(
      tx(() => {
        mutationReceipt(
          uid,
          'plan:substitute',
          req.get('Idempotency-Key'),
          { id, index, dish_id },
          () => {
            const p = getPlan(uid, id)
            const { slot, limits, count, max } = substitutionLimits(uid, p, index)
            const d = item(dish_id, limits)
            validatePlanned(d, limits, p, slot)
            if (d.price > max) fail('BUDGET', 'That substitution exceeds the plan budget.')
            if ((count.get(familyName(d.name)) ?? 0) >= (p.constraints?.maxRepeats ?? Infinity))
              fail('VARIETY', 'That meal would exceed the repeat limit.')
            slot.dish_id = dish_id
            slot.plannedCost = d.price * quantityOf(slot)
            if (describe(uid, p).total > p.budget)
              fail('BUDGET', 'That substitution exceeds the plan budget.')
            save(uid, p)
            rememberEpisode(uid, 'meal substituted', p.id, d.name)
            return { id }
          },
        )
        return describe(uid, getPlan(uid, id))
      }),
    )
  })
  app.post('/api/plans/:id/prepare', (req, res) => {
    const { index } = z.strictObject({ index: slotIndex }).parse(req.body)
    const uid = res.locals.uid
    const id = z.uuid().parse(req.params.id)
    res.json(
      tx(() => {
        mutationReceipt(uid, 'plan:prepare', req.get('Idempotency-Key'), { id, index }, () => {
          const p = getPlan(uid, id)
          if (describe(uid, p).total > p.budget)
            fail('BUDGET', 'Prices changed. Review the plan budget before preparing a meal.')
          const slot = slotAt(p, index)
          validatePlanned(item(slot.dish_id, effective(uid)), effective(uid), p, slot)
          const staged = stageLines(
            uid,
            [{ dish_id: slot.dish_id, quantity: quantityOf(slot) }],
            planRestrictions(p.constraints),
          )
          quotePlannedPurchase(uid, staged.version, slot.plannedCost ?? staged.subtotal, {
            planId: p.id,
            slot: index,
            dish: slot.dish_id,
            quantity: quantityOf(slot),
          })
          return { id }
        })
        return cart(uid)
      }),
    )
  })
  app.get('/api/reminders', (_, res) =>
    res.json({
      settings: preferences(res.locals.uid),
      inbox: reminderInbox(res.locals.uid),
      due: dueReminders(res.locals.uid),
      reminders: all<Reminder>(
        'SELECT id,label,did,quantity,due,repeat,status FROM draft_reminders WHERE uid=? ORDER BY due',
        res.locals.uid,
      ).map((r) => ({
        ...r,
        dish: item(r.did, effective(res.locals.uid)).name,
        items: snapshot(r).lines.map((l) => ({
          ...l,
          name: item(l.dish_id, effective(res.locals.uid)).name,
        })),
      })),
    }),
  )
  app.post('/api/reminders/:id/read', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const { due } = z.strictObject({ due: z.int().positive() }).parse(req.body)
    const uid = res.locals.uid
    res.json(
      tx(() =>
        mutationReceipt(uid, 'reminder:read', req.get('Idempotency-Key'), { id, due }, () => {
          if (!acknowledgeReminder(uid, id, due))
            fail('NOT_FOUND', 'Reminder notice unavailable.', 404)
          return { ok: true }
        }),
      ),
    )
  })
  app.put('/api/reminders/settings', (req, res) => {
    const input = settingsField.parse(req.body)
    const uid = res.locals.uid
    res.json(
      tx(() => {
        mutationReceipt(uid, 'reminder:settings', req.get('Idempotency-Key'), input, () => {
          const settings = { ...preferences(uid), ...input }
          run('INSERT OR REPLACE INTO reminder_settings VALUES(?,?)', uid, JSON.stringify(settings))
          return { ok: true }
        })
        return preferences(uid)
      }),
    )
  })
  app.post('/api/reminders', (req, res) =>
    res.json(schedule(res.locals.uid, req.body, req.get('Idempotency-Key'))),
  )
  app.post('/api/reminders/:id', (req, res) =>
    res.json(actOnReminder(res.locals.uid, req.params.id, req.body, req.get('Idempotency-Key'))),
  )
  app.put('/api/spending/targets', (req, res) => {
    const { period, target } = z
      .strictObject({
        period: z.enum(['day', 'week', 'month']),
        target: z.int().min(1).max(1000000).nullable(),
      })
      .parse(req.body)
    const uid = res.locals.uid
    res.json(
      tx(() =>
        mutationReceipt(
          uid,
          'spending:target',
          req.get('Idempotency-Key'),
          { period, target },
          () => {
            if (target === null)
              run('DELETE FROM spending_targets WHERE uid=? AND period=?', uid, period)
            else
              run(
                'INSERT INTO spending_targets VALUES(?,?,?) ON CONFLICT(uid,period) DO UPDATE SET amount=excluded.amount',
                uid,
                period,
                target,
              )
            return { period, target }
          },
        ),
      ),
    )
  })
  app.get('/api/spending', (req, res) => {
    const { period, date, extra } = z
      .strictObject({
        period: z.enum(['day', 'week', 'month']).default('week'),
        date: dateField.default(localDate(Date.now())),
        extra: z.coerce.number().int().nonnegative().max(1000000).default(0),
      })
      .parse(req.query)
    res.json(spending(res.locals.uid, period, date, extra))
  })
  app.get('/api/shared-groups', (_, res) => res.json(sharedGroups(res.locals.uid)))
  app.post('/api/shared-groups', (req, res) =>
    res.json(createShared(res.locals.uid, req.body, req.get('Idempotency-Key'))),
  )
  app.post('/api/shared-groups/join', (req, res) =>
    res.json(joinShared(res.locals.uid, req.body, req.get('Idempotency-Key'))),
  )
  app.get('/api/shared-groups/:id', (req, res) =>
    res.json(sharedGroup(res.locals.uid, req.params.id)),
  )
  app.post('/api/shared-groups/:id', (req, res) =>
    res.json(changeShared(res.locals.uid, req.params.id, req.body, req.get('Idempotency-Key'))),
  )
  app.post('/api/shared-groups/:id/discard', (req, res) => {
    z.strictObject({ clear_cart: z.literal(true) }).parse(req.body)
    res.json(discardStaged(res.locals.uid, req.params.id, req.get('Idempotency-Key')))
  })
}

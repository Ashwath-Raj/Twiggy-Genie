import { acknowledgeReminder, reminderInbox } from './reminder-inbox.ts'
import { rememberEpisode } from './episodes.ts'
import { checkStock } from './inventory.ts'
import type { Express } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { all, db, one, run, tx } from './db.ts'
import { did, fail } from './schema.ts'
import { effective } from './policy.ts'
import { item, search, validate, type Item } from './catalogue.ts'
import { cart, changeInTx, type Cart } from './commerce.ts'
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
const labelField = z.string().trim().min(1).max(90)
const slotsField = z
  .array(z.enum(['Breakfast', 'Lunch', 'Dinner']))
  .min(1)
  .max(3)
  .refine((slots) => new Set(slots).size === slots.length)
export const generatePlanInput = z.strictObject({
  name: labelField,
  start: dateField,
  days: z.union([z.literal(1), z.literal(7)]),
  meals: slotsField,
  budget: budgetField,
})
type Slot = { date: string; meal: string; dish_id: string }
type Plan = {
  id: string
  name: string
  start: string
  days: number
  meals: string[]
  budget: number
  slots: Slot[]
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
function describe(uid: number, p: Plan) {
  const limits = effective(uid)
  const slots = p.slots.map((s) => {
    const dish = item(s.dish_id, limits)
    let blocked: string | undefined
    try {
      validate(dish, limits)
      if (dish.price > limits.budget) fail('BUDGET', 'Over your current order limit.')
    } catch (e) {
      blocked = (e as Error).message
    }
    return { ...s, dish, blocked }
  })
  return {
    ...p,
    slots,
    total: slots.reduce((s, x) => s + x.dish.price, 0),
    perMeal: Math.floor(p.budget / p.slots.length),
  }
}
export function generatePlan(uid: number, body: unknown) {
  const input = generatePlanInput.parse(body),
    count = input.days * input.meals.length
  const max_price = Math.floor(input.budget / count)
  if (!max_price) fail('BUDGET', 'Allocate at least one rupee per meal.')
  const pool = search(uid, { max_price, limit: 100, sort: 'recommended' }).dishes
  if (!pool.length)
    fail(
      'NO_MEALS',
      'No eligible dishes fit the allocation per meal. Change the budget or number of meals.',
    )
  const cuisines = new Map<string, number>(),
    dishes = new Map<string, number>()
  const p: Plan = { ...input, id: randomUUID(), slots: [] }
  for (let d = 0; d < input.days; d++) {
    for (const meal of input.meals) {
      const ranked = pool
        .slice()
        .sort(
          (a, b) =>
            (cuisines.get(a.cuisine) ?? 0) - (cuisines.get(b.cuisine) ?? 0) ||
            (dishes.get(a.id) ?? 0) - (dishes.get(b.id) ?? 0),
        )
      const chosen = ranked[0]
      cuisines.set(chosen.cuisine, (cuisines.get(chosen.cuisine) ?? 0) + 1)
      dishes.set(chosen.id, (dishes.get(chosen.id) ?? 0) + 1)
      p.slots.push({ date: localDate(dateStart(input.start) + d * day), meal, dish_id: chosen.id })
    }
  }
  tx(() => {
    save(uid, p)
    rememberEpisode(uid, 'plan created', p.id, p.days + '-day meal plan')
  })
  return describe(uid, p)
}
const slotIndex = z.int().nonnegative().max(20)
function slotAt(p: Plan, i: number) {
  if (!p.slots[i]) fail('NOT_FOUND', 'Meal unavailable.', 404)
  return p.slots[i]
}
type DraftLine = { dish_id: string; quantity: number }
function stageLines(uid: number, lines: DraftLine[]) {
  if (
    cart(uid).items.length ||
    one("SELECT 1 FROM shared_groups WHERE host=? AND state='staged'", uid)
  )
    fail('CART_BUSY', 'Finish your current cart before opening a separate meal draft.')
  let next = cart(uid)
  for (const l of lines) next = changeInTx(uid, { ...l, mode: 'add' })
  return next
}
function options(uid: number, p: Plan, index: number) {
  slotAt(p, index)
  const limits = effective(uid)
  const used = p.slots.reduce((s, x, i) => s + (i === index ? 0 : item(x.dish_id, limits).price), 0)
  const max_price = p.budget - used
  if (max_price <= 0) return []
  return search(uid, { max_price, limit: 100 }).dishes.filter(
    (d) => d.id !== p.slots[index].dish_id,
  )
}
const commonSchedule = z.strictObject({
  label: labelField,
  due: z.int().positive(),
  repeat: z.enum(['once', 'daily', 'weekly']),
})
function schedule(uid: number, body: unknown) {
  const input = z
    .union([
      commonSchedule.extend({ dish_id: did, quantity: z.int().min(1).max(100).default(1) }),
      commonSchedule.extend({ source: z.literal('cart') }),
      commonSchedule.extend({ source: z.literal('receipt'), order_id: z.uuid() }),
    ])
    .parse(body)
  const { label, due, repeat } = input
  if (due <= Date.now() || due > Date.now() + 366 * day)
    fail('DATE', 'Choose a time in the coming year.')
  return tx(() => {
    let lines: DraftLine[]
    if ('dish_id' in input) lines = [{ dish_id: input.dish_id, quantity: input.quantity }]
    else {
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
    const limits = effective(uid)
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
    run('INSERT INTO reminder_baskets VALUES(?,?,?)', id, JSON.stringify(lines), due)
    return { id }
  })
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
  return {
    lines: b ? (JSON.parse(b.body) as DraftLine[]) : [{ dish_id: r.did, quantity: r.quantity }],
    cadence: b?.cadence ?? r.due,
  }
}
function actOnReminder(uid: number, id: string, body: unknown) {
  const { action } = z
    .strictObject({ action: z.enum(['prepare', 'skip', 'cancel', 'snooze']) })
    .parse(body)
  return tx(() => {
    const r = one<Reminder>(
      "SELECT * FROM draft_reminders WHERE uid=? AND id=? AND status='active'",
      uid,
      z.uuid().parse(id),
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
      draft = stageLines(uid, saved.lines)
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
    return { ok: true, draft }
  })
}
type Receipt = {
  total: number
  items: (Pick<Item, 'restaurant' | 'cuisine'> & { subtotal: number; quantity: number })[]
}
export function spending(uid: number, period: 'week' | 'month', anchor: string) {
  const now = Date.now(),
    asOf = dateStart(anchor),
    date = new Date(asOf + india)
  const start =
    period === 'week'
      ? asOf - ((date.getUTCDay() + 6) % 7) * day
      : Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) - india
  const end =
    period === 'week'
      ? start + 7 * day
      : Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - india
  const previousStart =
    period === 'week'
      ? start - 7 * day
      : Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1) - india
  const rows = all<{ id: string; receipt: string; created: number; others: number }>(
    `SELECT o.id,o.receipt,o.created,COALESCE((SELECT SUM(a.amount) FROM group_allocations a WHERE a.order_id=o.id AND a.uid<>o.uid),0) others
       FROM orders o WHERE o.uid=? AND o.status NOT IN ('CANCELLED','REJECTED') AND o.created>=? AND o.created<? ORDER BY o.created DESC`,
    uid,
    previousStart,
    end,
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
  let total = 0,
    organizerShare = 0,
    previous = 0
  for (const r of rows) {
    const receipt = JSON.parse(r.receipt) as Receipt
    if (r.created < start) {
      previous += receipt.total
      continue
    }
    total += receipt.total
    organizerShare += Math.max(0, receipt.total - r.others)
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
    end,
  )
  const elapsed = Math.max(1, Math.min((end - start) / day, Math.floor((now - start) / day) + 1))
  const personalTotal =
    organizerShare +
    allocations.reduce((sum, row) => sum + (row.organizer === uid ? 0 : row.amount), 0)
  const personalForecast = Math.round((personalTotal / elapsed) * ((end - start) / day))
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
    personalForecast,
    target,
    remaining: target === null ? null : target - personalTotal,
    forecastOver: target === null ? null : Math.max(0, personalForecast - target),
    change: total - previous,
    forecast: Math.round((total / elapsed) * ((end - start) / day)),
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
  app.post('/api/plans', (req, res) => res.json(generatePlan(res.locals.uid, req.body)))
  app.delete('/api/plans/:id', (req, res) => {
    getPlan(res.locals.uid, req.params.id)
    run('DELETE FROM meal_plans WHERE uid=? AND id=?', res.locals.uid, req.params.id)
    res.json({ ok: true })
  })
  app.post('/api/plans/:id/reuse', (req, res) =>
    res.json(
      tx(() => {
        const { start } = z.strictObject({ start: dateField }).parse(req.body)
        const p = getPlan(res.locals.uid, req.params.id),
          shift = dateStart(start) - dateStart(p.start)
        const copy = {
          ...p,
          id: randomUUID(),
          start,
          slots: p.slots.map((s) => ({ ...s, date: localDate(dateStart(s.date) + shift) })),
        }
        const priced = describe(res.locals.uid, copy)
        if (priced.total > copy.budget || priced.slots.some((s) => s.blocked))
          fail(
            'STALE',
            'The plan no longer meets its budget, dietary or availability limits. Review its meals first.',
          )
        save(res.locals.uid, copy)
        return priced
      }),
    ),
  )
  app.get('/api/plans/:id/options/:index', (req, res) =>
    res.json(
      options(
        res.locals.uid,
        getPlan(res.locals.uid, req.params.id),
        slotIndex.parse(Number(req.params.index)),
      ),
    ),
  )
  app.post('/api/plans/:id/substitute', (req, res) =>
    res.json(
      tx(() => {
        const uid = res.locals.uid,
          { index, dish_id } = z.strictObject({ index: slotIndex, dish_id: did }).parse(req.body)
        const p = getPlan(uid, req.params.id),
          slot = slotAt(p, index),
          limits = effective(uid),
          d = item(dish_id, limits)
        validate(d, limits)
        if (d.price > limits.budget) fail('BUDGET', 'Over your current order limit.')
        slot.dish_id = dish_id
        const priced = describe(uid, p)
        if (priced.total > p.budget) fail('BUDGET', 'That substitution exceeds the plan budget.')
        save(uid, p)
        rememberEpisode(uid, 'meal substituted', p.id, d.name)
        return priced
      }),
    ),
  )
  app.post('/api/plans/:id/prepare', (req, res) =>
    res.json(
      tx(() => {
        const { index } = z.strictObject({ index: slotIndex }).parse(req.body),
          uid = res.locals.uid,
          p = getPlan(uid, req.params.id)
        if (describe(uid, p).total > p.budget)
          fail('BUDGET', 'Prices changed. Review the plan budget before preparing a meal.')
        return stageLines(uid, [{ dish_id: slotAt(p, index).dish_id, quantity: 1 }])
      }),
    ),
  )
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
    if (!acknowledgeReminder(res.locals.uid, id, due))
      fail('NOT_FOUND', 'Reminder notice unavailable.', 404)
    res.json({ ok: true })
  })
  app.put('/api/reminders/settings', (req, res) => {
    const input = settingsField.parse(req.body)
    const settings = { ...preferences(res.locals.uid), ...input }
    run(
      'INSERT OR REPLACE INTO reminder_settings VALUES(?,?)',
      res.locals.uid,
      JSON.stringify(settings),
    )
    res.json(settings)
  })
  app.post('/api/reminders', (req, res) => res.json(schedule(res.locals.uid, req.body)))
  app.post('/api/reminders/:id', (req, res) =>
    res.json(actOnReminder(res.locals.uid, req.params.id, req.body)),
  )
  app.put('/api/spending/targets', (req, res) => {
    const { period, target } = z
      .strictObject({
        period: z.enum(['week', 'month']),
        target: z.int().min(1).max(1000000).nullable(),
      })
      .parse(req.body)
    if (target === null)
      run('DELETE FROM spending_targets WHERE uid=? AND period=?', res.locals.uid, period)
    else
      run(
        'INSERT INTO spending_targets VALUES(?,?,?) ON CONFLICT(uid,period) DO UPDATE SET amount=excluded.amount',
        res.locals.uid,
        period,
        target,
      )
    res.json({ period, target })
  })
  app.get('/api/spending', (req, res) => {
    const { period, date } = z
      .strictObject({
        period: z.enum(['week', 'month']).default('week'),
        date: dateField.default(localDate(Date.now())),
      })
      .parse(req.query)
    res.json(spending(res.locals.uid, period, date))
  })
  app.get('/api/shared-groups', (_, res) => res.json(sharedGroups(res.locals.uid)))
  app.post('/api/shared-groups', (req, res) => res.json(createShared(res.locals.uid, req.body)))
  app.post('/api/shared-groups/join', (req, res) => res.json(joinShared(res.locals.uid, req.body)))
  app.get('/api/shared-groups/:id', (req, res) =>
    res.json(sharedGroup(res.locals.uid, req.params.id)),
  )
  app.post('/api/shared-groups/:id', (req, res) =>
    res.json(changeShared(res.locals.uid, req.params.id, req.body)),
  )
  app.post('/api/shared-groups/:id/discard', (req, res) => {
    z.strictObject({ clear_cart: z.literal(true) }).parse(req.body)
    res.json(discardStaged(res.locals.uid, req.params.id))
  })
}

import {
  requireActiveImportedRestaurant,
  requireImportedDishSale,
} from './catalogue-publication.ts'
import { weeklyHours } from './orders/weekly-hours.ts'
import type { Express, Request } from 'express'
import { z } from 'zod'
import { all, one, run, tx } from './db.ts'
import { dish, did, restaurant, rid, fail, type Dish, type Restaurant } from './schema.ts'
import { access, restaurantAccess } from './roles.ts'
import { manualFulfillment, stock, syncStock } from './inventory.ts'
import { track, transition, rejectOrderInTx, stages, type Order } from './commerce.ts'
import { getRestaurant, getRestaurantConfig } from './catalogue.ts'
import { mutationReceipt } from './persistence/mutation-receipts.ts'
import { operatingHours, setHoursPolicy, setWeeklySchedule } from './opening-hours.ts'
import {
  delayInput,
  restaurantSimulation,
  orderSimulation,
  setRestaurantSimulation,
  setOrderSimulation,
} from './simulation/simulation-events.ts'

const menuFields = dish.omit({ id: true, restaurant_id: true, rating: true })
const availability = z.strictObject({
  enabled: z.boolean(),
  units: z.int().min(0).max(100000).nullable(),
})
function audit(uid: number, r: string, action: string, detail: string) {
  run(
    'INSERT INTO ops_events(rid,uid,action,detail,created) VALUES(?,?,?,?,?)',
    r,
    uid,
    action,
    detail,
    Date.now(),
  )
}
export function updateMenuDishInTx(
  uid: number,
  restaurantId: string,
  dishId: string,
  patch: Partial<z.infer<typeof menuFields>>,
  source?: string,
) {
  const row = one<{ body: string }>(
    'SELECT body FROM dishes WHERE id=? AND rid=?',
    dishId,
    restaurantId,
  )
  if (!row) fail('NOT_FOUND', 'Dish not found.', 404)
  const body = JSON.stringify(dish.parse({ ...JSON.parse(row.body), ...patch }))
  run('UPDATE dishes SET body=? WHERE id=?', body, dishId)
  run('INSERT OR REPLACE INTO dish_overrides VALUES(?,?)', dishId, body)
  audit(
    uid,
    restaurantId,
    source ? 'reviewed menu price published' : 'dish updated',
    dishId + ' ' + JSON.stringify(patch) + (source ? ' · ' + source : ''),
  )
}
type Ticket = { id: string; status: Order['status']; created: number; receipt: string }
export function dashboard(r: string) {
  const tickets = all<Ticket>(
    `SELECT id,status,created,receipt FROM orders WHERE json_extract(receipt,'$.items[0].restaurant_id')=? ORDER BY created DESC,rowid DESC LIMIT 100`,
    r,
  )
  const orders = tickets.map((t) => {
    const c: Order = JSON.parse(t.receipt)
    return {
      id: t.id,
      status: t.status,
      created: t.created,
      simulation: orderSimulation(t.id),
      total: c.total,
      items: c.items.map((d) => ({ name: d.name, quantity: d.quantity })),
    }
  })
  const since = Date.now() - 30 * 86400000
  const summary = one<{ orders: number; revenue: number; cancelled: number; rejected: number }>(
    `SELECT COUNT(*) orders,COALESCE(SUM(CASE WHEN status NOT IN ('CANCELLED','REJECTED') THEN json_extract(receipt,'$.total') ELSE 0 END),0) revenue,COUNT(*) FILTER(WHERE status='CANCELLED') cancelled,COUNT(*) FILTER(WHERE status='REJECTED') rejected FROM orders WHERE json_extract(receipt,'$.items[0].restaurant_id')=? AND created>=?`,
    r,
    since,
  )!
  const demand = all<{ name: string; quantity: number }>(
    `SELECT json_extract(j.value,'$.name') name,SUM(json_extract(j.value,'$.quantity')) quantity FROM orders o,json_each(o.receipt,'$.items') j WHERE o.created>=? AND o.status NOT IN ('CANCELLED','REJECTED') AND json_extract(j.value,'$.restaurant_id')=? GROUP BY name ORDER BY quantity DESC,name LIMIT 10`,
    since,
    r,
  )
  return {
    restaurant: getRestaurant(r),
    manualFulfillment: manualFulfillment(r),
    simulation: restaurantSimulation(r),
    menu: all<{ body: string; available: number }>(
      'SELECT body,available FROM dishes WHERE rid=? ORDER BY id',
      r,
    ).map((row) => {
      const d: Dish = JSON.parse(row.body)
      return {
        ...d,
        enabled: !!(stock(d.id)?.enabled ?? row.available),
        units: stock(d.id)?.units ?? null,
      }
    }),
    orders,
    summary,
    demand,
    audit: all<{ action: string; detail: string; created: number; uid: number | null }>(
      'SELECT action,detail,created,uid FROM ops_events WHERE rid=? ORDER BY id DESC LIMIT 100',
      r,
    ),
  }
}
function operatorMutation<T>(
  req: Request,
  uid: number,
  scope: string,
  input: unknown,
  apply: () => T,
) {
  return tx(() => mutationReceipt(uid, 'ops:' + scope, req.get('Idempotency-Key'), input, apply))
}
export function mountOperations(app: Express) {
  app.get('/api/access', (_, res) => res.json(access(res.locals.uid)))
  app.use('/api/operations/:rid', (req, res, next) => {
    restaurantAccess(res.locals.uid, rid.parse(req.params.rid))
    next()
  })
  const base = '/api/operations/:rid'
  app.get(base, (req, res) => res.json(dashboard(req.params.rid)))
  app.patch(base, (req, res) => {
    const r = rid.parse(req.params.rid)
    requireActiveImportedRestaurant(r)
    const { manual, enforce_hours, simulation, ...changes } = restaurant
      .pick({ name: true, cuisine: true, open_hours: true, is_open: true })
      .extend({
        open_hours: operatingHours,
        enforce_hours: z.boolean(),
        manual: z.boolean(),
        simulation: delayInput,
      })
      .partial()
      .parse(req.body)
    const saved = operatorMutation(
      req,
      res.locals.uid,
      'restaurant',
      { r, changes, manual, enforce_hours, simulation },
      () => {
        if (manual !== undefined)
          run('INSERT OR REPLACE INTO restaurant_fulfillment VALUES(?,?)', r, Number(manual))
        if (simulation) setRestaurantSimulation(r, simulation)
        if (enforce_hours !== undefined) setHoursPolicy(r, enforce_hours)
        const value: Restaurant = { ...getRestaurantConfig(r), ...changes }
        run('UPDATE restaurants SET body=? WHERE id=?', JSON.stringify(value), r)
        run('INSERT OR REPLACE INTO restaurant_overrides VALUES(?,?)', r, JSON.stringify(value))
        audit(
          res.locals.uid,
          r,
          'restaurant updated',
          JSON.stringify({ ...changes, manual, enforce_hours, simulation }),
        )
        return { ok: true }
      },
    )
    res.json(saved)
  })
  app.put(base + '/schedule', (req, res) => {
    const { schedule } = z.strictObject({ schedule: weeklyHours.nullable() }).parse(req.body)
    const restaurant = rid.parse(req.params.rid)
    const saved = operatorMutation(
      req,
      res.locals.uid,
      'schedule',
      { restaurant, schedule },
      () => {
        setWeeklySchedule(restaurant, schedule)
        audit(res.locals.uid, restaurant, 'service schedule updated', JSON.stringify(schedule))
        return { ok: true }
      },
    )
    res.json(saved)
  })
  app.post(base + '/menu', (req, res) => {
    const input = menuFields.parse(req.body),
      r = String(req.params.rid)
    requireActiveImportedRestaurant(r)
    const id = operatorMutation(req, res.locals.uid, 'menu:create', { r, input }, () => {
      const n = one<{ n: number }>(
        'SELECT COALESCE(MAX(CAST(substr(id,2) AS INTEGER)),0)+1 n FROM dishes',
      )!.n
      if (n > 9999) fail('CAPACITY', 'Dish identifier range is full.')
      const id = 'D' + String(n).padStart(4, '0')
      const body = JSON.stringify({ ...input, id, restaurant_id: r, rating: 0 })
      run('INSERT INTO dishes(id,rid,body) VALUES(?,?,?)', id, r, body)
      audit(res.locals.uid, r, 'dish created', id + ' ' + input.name)
      return id
    })
    res.status(201).json({ id })
  })
  app.use(base + '/menu/:did', (req, _res, next) => {
    if (
      !one(
        'SELECT 1 FROM dishes WHERE id=? AND rid=?',
        did.parse(req.params.did),
        String(req.params.rid),
      )
    )
      fail('NOT_FOUND', 'Dish not found.', 404)
    next()
  })
  app.patch(base + '/menu/:did', (req, res) => {
    const patch = menuFields.partial().parse(req.body),
      id = String(req.params.did)
    const r = String(req.params.rid)
    const saved = operatorMutation(req, res.locals.uid, 'menu:update', { r, id, patch }, () => {
      updateMenuDishInTx(res.locals.uid, r, id, patch)
      return { ok: true }
    })
    res.json(saved)
  })
  app.put(base + '/menu/:did/stock', (req, res) => {
    const { enabled, units } = availability.parse(req.body),
      id = String(req.params.did)
    if (enabled) requireImportedDishSale(id)
    const saved = operatorMutation(
      req,
      res.locals.uid,
      'stock',
      { r: req.params.rid, id, enabled, units },
      () => {
        run('INSERT OR REPLACE INTO inventory VALUES(?,?,?)', id, Number(enabled), units)
        syncStock(id)
        audit(
          res.locals.uid,
          String(req.params.rid),
          'inventory set',
          id + ' ' + (enabled ? 'on sale' : 'withdrawn') + ' · ' + (units ?? 'unlimited'),
        )
        return { ok: true }
      },
    )
    res.json(saved)
  })
  const participant = (restaurantId: string, orderId: string) => {
    const row = one<{ uid: number }>(
      `SELECT uid FROM orders WHERE id=? AND json_extract(receipt,'$.items[0].restaurant_id')=?`,
      orderId,
      restaurantId,
    )
    if (!row) fail('NOT_FOUND', 'Order not found.', 404)
    return row.uid
  }
  app.put(base + '/orders/:oid/delay', (req, res) => {
    const delay = delayInput.parse(req.body)
    const id = z.uuid().parse(req.params.oid),
      r = rid.parse(req.params.rid)
    const saved = operatorMutation(req, res.locals.uid, 'order:delay', { r, id, delay }, () => {
      const order = track(participant(r, id), id)
      if (['DELIVERED', 'CANCELLED', 'REJECTED'].includes(order.status))
        fail('STATE', 'This order has finished.')
      if (
        order.status === 'OUT_FOR_DELIVERY' &&
        delay.preparation !== orderSimulation(id).preparation
      )
        fail('STATE', 'Preparation is complete.')
      setOrderSimulation(id, delay)
      audit(res.locals.uid, r, 'simulated order delays', id + ' ' + JSON.stringify(delay))
      return { ok: true }
    })
    res.json(saved)
  })
  app.post(base + '/orders/:oid', (req, res) => {
    const { stage } = z
      .strictObject({
        stage: z.enum(['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'REJECTED']),
      })
      .parse(req.body)
    const id = z.uuid().parse(req.params.oid),
      r = rid.parse(req.params.rid)
    const saved = operatorMutation(req, res.locals.uid, 'order:stage', { r, id, stage }, () => {
      const uid = participant(r, id)
      if (stage === 'REJECTED') {
        rejectOrderInTx(uid, id)
        audit(res.locals.uid, r, 'order rejected', id)
      } else {
        const current = track(uid, id)
        if (stages.indexOf(stage) !== stages.indexOf(current.status as (typeof stages)[number]) + 1)
          fail('STATE', 'Refresh the queue and select the next stage.')
        transition(uid, id, current.status, stage)
        audit(res.locals.uid, r, 'order advanced', id + ' ' + stage)
      }
      return { ok: true }
    })
    res.json(saved)
  })
}

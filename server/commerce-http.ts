import type { Express } from 'express'
import { z } from 'zod'
import { getRestaurant, item, validate } from './catalogue.ts'
import { cart, cartRequestKey, changeOnce, reorder, track } from './commerce.ts'
import { orderEvents } from './order-audit.ts'
import { effective } from './policy.ts'
import { did, edit, rid, errorResult, fail } from './schema.ts'
import { recordToolPolicy } from './control-runtime.ts'

export function availability(uid: number, id: string) {
  const restaurant = getRestaurant(id)
  const { city } = effective(uid)
  return {
    restaurant_id: id,
    name: restaurant.name,
    city: restaurant.city,
    hours: restaurant.open_hours,
    ...restaurant.availability,
    delivers_to_city: restaurant.city === city,
  }
}

export const deliveryInput = z.strictObject({ dish_id: did.optional() })
export function delivery(uid: number, dishId?: string) {
  if (dishId) {
    const p = effective(uid)
    const d = item(dishId, p)
    validate(d, p)
    return d.etaDetail
  }
  const current = cart(uid, true)
  if (!current.items.length) fail('EMPTY', 'Choose a dish or add an item to your cart.')
  // The kitchen's slowest selected dish determines the preparation estimate.
  return current.items.reduce((a, b) => (a.eta >= b.eta ? a : b)).etaDetail
}

export function auditedCartRequest(uid: number, body: unknown, key: string) {
  try {
    const result = changeOnce(uid, edit.parse(body), cartRequestKey.parse(key))
    if (!result.replayed) recordToolPolicy('add_to_cart', true, result.cart)
    return result
  } catch (error) {
    recordToolPolicy('add_to_cart', false, errorResult(error))
    throw error
  }
}

export function mountCommerce(app: Express) {
  app.post('/api/cart/items', (req, res, next) => {
    const key = req.get('Idempotency-Key')
    if (key === undefined) return next()
    const result = auditedCartRequest(res.locals.uid, req.body, key)
    res.set('Idempotency-Replayed', String(result.replayed)).json(result.cart)
  })

  app.get('/api/orders/:id/events', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const order = track(res.locals.uid, id)
    res.json({ events: orderEvents(res.locals.uid, id), simulation: order.simulation })
  })
  app.post('/api/orders/:id/reorder', (req, res) => {
    z.strictObject({}).parse(req.body)
    res.json(reorder(res.locals.uid, z.uuid().parse(req.params.id)))
  })
  app.post('/api/delivery/estimate', (req, res) =>
    res.json(delivery(res.locals.uid, deliveryInput.parse(req.body).dish_id)),
  )
  app.get('/api/restaurants/:id/availability', (req, res) =>
    res.json(availability(res.locals.uid, rid.parse(req.params.id))),
  )
}

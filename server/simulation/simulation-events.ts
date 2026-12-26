import { z } from 'zod'
import { db, one, run } from '../db.ts'
import { invalidateRestaurant } from '../commerce-invalidation.ts'

export const delayInput = z.strictObject({
  preparation: z.int().min(0).max(180),
  delivery: z.int().min(0).max(180),
})
export type SimulationDelay = z.infer<typeof delayInput>

db.exec(`
  CREATE TABLE IF NOT EXISTS restaurant_simulation (
    rid TEXT PRIMARY KEY REFERENCES restaurants ON DELETE CASCADE,
    preparation INTEGER NOT NULL,
    delivery INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS order_simulation (
    oid TEXT PRIMARY KEY REFERENCES orders ON DELETE CASCADE,
    preparation INTEGER NOT NULL,
    delivery INTEGER NOT NULL
  );
`)

export const restaurantSimulation = (rid: string): SimulationDelay =>
  one('SELECT preparation, delivery FROM restaurant_simulation WHERE rid=?', rid) ?? {
    preparation: 0,
    delivery: 0,
  }

export const orderSimulation = (id: string): SimulationDelay =>
  one('SELECT preparation, delivery FROM order_simulation WHERE oid=?', id) ?? {
    preparation: 0,
    delivery: 0,
  }

export function setRestaurantSimulation(rid: string, delay: SimulationDelay) {
  const previous = restaurantSimulation(rid)
  if (previous.preparation === delay.preparation && previous.delivery === delay.delivery) return
  run(
    'INSERT OR REPLACE INTO restaurant_simulation VALUES(?,?,?)',
    rid,
    delay.preparation,
    delay.delivery,
  )
  invalidateRestaurant(rid)
}

export function setOrderSimulation(id: string, delay: SimulationDelay) {
  run(
    'INSERT OR REPLACE INTO order_simulation VALUES(?,?,?)',
    id,
    delay.preparation,
    delay.delivery,
  )
}

export function initializeOrderSimulation(id: string, rid: string) {
  const delay = restaurantSimulation(rid)
  if (delay.preparation || delay.delivery) setOrderSimulation(id, delay)
}

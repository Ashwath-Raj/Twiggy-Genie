import { db, run } from './db.ts'

const restaurantCarts = 'SELECT DISTINCT c.uid FROM cart c JOIN dishes d ON d.id=c.did WHERE d.rid='
const dishCarts = 'SELECT uid FROM cart WHERE did='

db.exec(`
  CREATE INDEX IF NOT EXISTS carts_by_dish ON cart(did);
  CREATE TRIGGER IF NOT EXISTS invalidate_cart_after_dish_change
    AFTER UPDATE OF body, available ON dishes
    WHEN OLD.body IS NOT NEW.body OR OLD.available IS NOT NEW.available
    BEGIN
      UPDATE users SET version=version+1 WHERE id IN (${dishCarts}NEW.id);
      DELETE FROM confirmations WHERE uid IN (${dishCarts}NEW.id);
    END;
  CREATE TRIGGER IF NOT EXISTS invalidate_cart_after_restaurant_change
    AFTER UPDATE OF body, city ON restaurants
    WHEN OLD.body IS NOT NEW.body OR OLD.city IS NOT NEW.city
    BEGIN
      UPDATE users SET version=version+1 WHERE id IN (${restaurantCarts}NEW.id);
      DELETE FROM confirmations WHERE uid IN (${restaurantCarts}NEW.id);
    END;
`)

// Schedule and delay settings live alongside the catalogue and affect the same previews.
// These callers run in the operator transaction or an isolated simulation.
export function invalidateRestaurant(id: string) {
  run('UPDATE users SET version=version+1 WHERE id IN (' + restaurantCarts + '?)', id)
  run('DELETE FROM confirmations WHERE uid IN (' + restaurantCarts + '?)', id)
}

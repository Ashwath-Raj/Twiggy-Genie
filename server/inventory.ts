import { db, all, one, run } from './db.ts'
import { fail } from './schema.ts'

db.exec(`
CREATE TABLE IF NOT EXISTS restaurant_overrides(rid TEXT PRIMARY KEY REFERENCES restaurants,body TEXT);
CREATE TABLE IF NOT EXISTS dish_overrides(did TEXT PRIMARY KEY REFERENCES dishes,body TEXT);
CREATE TABLE IF NOT EXISTS inventory(did TEXT PRIMARY KEY REFERENCES dishes,enabled INTEGER NOT NULL,units INTEGER CHECK(units IS NULL OR units>=0));
CREATE TABLE IF NOT EXISTS allocations(oid TEXT REFERENCES orders ON DELETE CASCADE,did TEXT REFERENCES dishes,qty INTEGER,PRIMARY KEY(oid,did));
CREATE TABLE IF NOT EXISTS restaurant_fulfillment(rid TEXT PRIMARY KEY REFERENCES restaurants,manual INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_events(id INTEGER PRIMARY KEY,rid TEXT REFERENCES restaurants,uid INTEGER REFERENCES users ON DELETE SET NULL,action TEXT,detail TEXT,created INTEGER);
CREATE INDEX IF NOT EXISTS ops_history ON ops_events(rid,id);
`)
export function restoreOverrides() {
  run(
    'UPDATE restaurants SET body=(SELECT body FROM restaurant_overrides WHERE rid=restaurants.id) WHERE id IN (SELECT rid FROM restaurant_overrides)',
  )
  run(
    'UPDATE dishes SET body=(SELECT body FROM dish_overrides WHERE did=dishes.id) WHERE id IN (SELECT did FROM dish_overrides)',
  )
}
export function stock(did: string) {
  return one<{ enabled: number; units: number | null }>(
    'SELECT enabled,units FROM inventory WHERE did=?',
    did,
  )
}
export function syncStock(did: string) {
  run(
    'UPDATE dishes SET available=(SELECT enabled AND (units IS NULL OR units>0) FROM inventory WHERE did=?) WHERE id=?',
    did,
    did,
  )
}
export function checkStock(did: string, qty: number) {
  const s = stock(did)
  if (s && (!s.enabled || (s.units !== null && s.units < qty)))
    fail('STOCK', 'Insufficient inventory for the selected quantity.')
}
export function allocate(oid: string, items: { id: string; quantity: number }[]) {
  for (const d of items) {
    checkStock(d.id, d.quantity)
    if (
      run('UPDATE inventory SET units=units-? WHERE did=? AND units IS NOT NULL', d.quantity, d.id)
        .changes
    ) {
      run('INSERT INTO allocations VALUES(?,?,?)', oid, d.id, d.quantity)
      syncStock(d.id)
    }
  }
}
export function restoreStock(oid: string) {
  for (const a of all<{ did: string; qty: number }>(
    'SELECT did,qty FROM allocations WHERE oid=?',
    oid,
  )) {
    run('UPDATE inventory SET units=units+? WHERE did=?', a.qty, a.did)
    syncStock(a.did)
  }
  run('DELETE FROM allocations WHERE oid=?', oid)
}

export const manualFulfillment = (rid: string) =>
  !!one<{ manual: number }>('SELECT manual FROM restaurant_fulfillment WHERE rid=?', rid)?.manual

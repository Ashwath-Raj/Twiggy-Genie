import { all, db, one } from '../db.ts'
import { fail } from '../schema.ts'

db.exec(`
  CREATE TABLE IF NOT EXISTS order_audit (
    seq INTEGER PRIMARY KEY,
    oid TEXT NOT NULL REFERENCES orders ON DELETE CASCADE,
    previous TEXT,
    status TEXT NOT NULL,
    recorded INTEGER NOT NULL,
    source TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS by_order_audit ON order_audit(oid,seq);
  CREATE TRIGGER IF NOT EXISTS audit_order_created AFTER INSERT ON orders BEGIN
    INSERT INTO order_audit(oid,status,recorded,source)
      VALUES(NEW.id,NEW.status,NEW.created,'placement');
  END;
  CREATE TRIGGER IF NOT EXISTS audit_order_transition AFTER UPDATE OF status ON orders
    WHEN OLD.status != NEW.status BEGIN
    INSERT INTO order_audit(oid,previous,status,recorded,source)
      VALUES(NEW.id,OLD.status,NEW.status,CAST(unixepoch('subsec')*1000 AS INTEGER),'transition');
  END;
  INSERT INTO order_audit(oid,status,recorded,source)
    SELECT id,status,CASE WHEN status='PLACED' THEN created ELSE CAST(unixepoch('subsec')*1000 AS INTEGER) END,
      'migration'
    FROM orders WHERE NOT EXISTS (SELECT 1 FROM order_audit WHERE oid=orders.id);
`)

export function orderEvents(uid: number, id: string) {
  if (!one('SELECT 1 FROM orders WHERE uid=? AND id=?', uid, id))
    fail('NOT_FOUND', 'Order not found.', 404)
  return all<{ status: string; previous: string | null; recorded: number; source: string }>(
    'SELECT status,previous,recorded,source FROM order_audit WHERE oid=? ORDER BY seq',
    id,
  )
}

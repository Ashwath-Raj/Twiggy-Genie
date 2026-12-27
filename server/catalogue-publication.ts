import { safePreferenceText } from './security/redaction.ts'
import { captureCatalogueInTransaction } from './catalogue-snapshot.ts'
import { randomUUID } from 'node:crypto'
import type { Express } from 'express'
import { z } from 'zod'
import './commerce-invalidation.ts'
import { all, db, hash, log, one, run, tx } from './db.ts'
import { syncStock } from './inventory.ts'
import { operatingHours, setHoursPolicy } from './opening-hours.ts'
import { mutationReceipt } from './persistence/mutation-receipts.ts'
import { refreshCatalogueIndex } from './retrieval-hybrid.ts'
import { requireOperator } from './roles.ts'
import { allergens, dish, fail, restaurant, rid } from './schema.ts'

const record = dish.omit({ rating: true, restaurant_id: true }).extend({
  price: z.int().positive().max(100000),
  prep_minutes: z.int().min(1).max(360),
  allergens: z.array(allergens).max(allergens.options.length),
  stock: z.int().min(0).max(100000),
})
const versionInput = z.strictObject({
  currency: z.literal('INR'),
  source: z.strictObject({
    kind: z.enum(['supplier_declaration', 'unverified_menu']),
    reference: z.string().trim().min(4).max(240).refine(safePreferenceText),
  }),
  restaurantId: rid,
  restaurant: restaurant
    .omit({ id: true, rating: true, description: true })
    .extend({
      open_hours: operatingHours,
    })
    .optional(),
  dishes: z.array(record).min(1).max(100),
})
type Input = z.output<typeof versionInput>
type Version = {
  id: string
  status: 'draft' | 'approved' | 'published' | 'rolled_back'
  inputs: string
  fingerprint: string
  created: number
  author: number | null
}
const normalize = (label: string) => label.toLowerCase().replace(/[^a-z0-9]/g, '')

db.exec(`
  CREATE TABLE IF NOT EXISTS catalogue_versions (
    id TEXT PRIMARY KEY, status TEXT NOT NULL, inputs TEXT NOT NULL, fingerprint TEXT NOT NULL,
    created INTEGER NOT NULL, author INTEGER REFERENCES users ON DELETE SET NULL
  );
  CREATE TABLE IF NOT EXISTS catalogue_version_audit (
    version TEXT NOT NULL REFERENCES catalogue_versions, action TEXT NOT NULL,
    actor INTEGER REFERENCES users ON DELETE SET NULL, created INTEGER NOT NULL,
    PRIMARY KEY(version,action)
  );
  CREATE TABLE IF NOT EXISTS catalogue_version_snapshots (
    version TEXT NOT NULL REFERENCES catalogue_versions,
    action TEXT NOT NULL CHECK(action IN ('publish','rollback')),
    snapshot TEXT NOT NULL REFERENCES catalogue_snapshots,
    captured INTEGER NOT NULL,
    PRIMARY KEY(version,action)
  );
  CREATE TABLE IF NOT EXISTS catalogue_imported_dishes (
    did TEXT PRIMARY KEY REFERENCES dishes, version TEXT NOT NULL REFERENCES catalogue_versions,
    sellable INTEGER NOT NULL CHECK(sellable IN (0,1))
  );
  CREATE TABLE IF NOT EXISTS catalogue_imported_restaurants (
    rid TEXT PRIMARY KEY REFERENCES restaurants, version TEXT NOT NULL REFERENCES catalogue_versions
  );
`)

export function requireImportedDishSale(id: string) {
  if (one('SELECT 1 FROM catalogue_imported_dishes WHERE did=? AND sellable=0', id))
    fail('UNVERIFIED_CATALOGUE', 'This listing is unverified or has been withdrawn.')
}

export function requireActiveImportedRestaurant(id: string) {
  if (
    one(
      `SELECT 1 FROM catalogue_imported_restaurants r JOIN catalogue_versions v ON v.id=r.version
      WHERE r.rid=? AND v.status='rolled_back'`,
      id,
    )
  )
    fail('WITHDRAWN_CATALOGUE', 'This restaurant was withdrawn.')
}

function validatePublication(input: Input) {
  const current = one('SELECT 1 FROM restaurants WHERE id=?', input.restaurantId)
  if (input.restaurant && current) fail('DUPLICATE', 'The restaurant ID already exists.')
  if (!input.restaurant && !current) fail('NOT_FOUND', 'The target restaurant is unavailable.', 404)
  requireActiveImportedRestaurant(input.restaurantId)
  if (input.restaurant) {
    const name = normalize(input.restaurant.name)
    const matching = all<{ name: string }>(
      "SELECT json_extract(body,'$.name') name FROM restaurants WHERE city=?",
      input.restaurant.city,
    )
    if (matching.some((row) => normalize(row.name) === name))
      fail('DUPLICATE', 'A restaurant already uses that name in this city.')
  }
  const names = new Set(
    all<{ name: string }>(
      "SELECT json_extract(body,'$.name') name FROM dishes WHERE rid=?",
      input.restaurantId,
    ).map((row) => normalize(row.name)),
  )
  const ids = new Set<string>()
  for (const row of input.dishes) {
    const name = normalize(row.name)
    if (
      !name ||
      ids.has(row.id) ||
      one('SELECT 1 FROM dishes WHERE id=?', row.id) ||
      names.has(name)
    )
      fail('DUPLICATE', 'Dish identifiers and names must be unique within the target menu.')
    if (row.jain_friendly && row.veg_type !== 'veg')
      fail('INVALID_INPUT', 'A Jain dish must be vegetarian.', 400)
    if (new Set(row.allergens).size !== row.allergens.length)
      fail('INVALID_INPUT', 'Remove duplicate allergen declarations.', 400)
    if (input.source.kind === 'unverified_menu' && row.stock !== 0)
      fail('UNVERIFIED_CATALOGUE', 'Unverified menu rows must have zero stock.', 400)
    ids.add(row.id)
    names.add(name)
  }
}

function readVersion(id: string) {
  const value = one<Version>('SELECT * FROM catalogue_versions WHERE id=?', id)
  if (!value) fail('NOT_FOUND', 'Catalogue version unavailable.', 404)
  return { ...value, inputs: versionInput.parse(JSON.parse(value.inputs)) }
}

function audit(version: string, action: string, uid: number) {
  run('INSERT INTO catalogue_version_audit VALUES(?,?,?,?)', version, action, uid, Date.now())
}

function publish(id: string, input: Input, uid: number) {
  validatePublication(input)
  const rid = input.restaurantId
  // Keep unverified menus in the version journal, outside the canonical catalogue and ranking index.
  if (input.source.kind === 'unverified_menu') return
  if (input.restaurant) {
    run(
      'INSERT INTO restaurants VALUES(?,?,?)',
      rid,
      input.restaurant.city,
      JSON.stringify({
        ...input.restaurant,
        id: rid,
        rating: 0,
        is_open: input.restaurant.is_open,
      }),
    )
    run('INSERT INTO catalogue_imported_restaurants VALUES(?,?)', rid, id)
    setHoursPolicy(rid, true)
  }
  for (const { stock, ...row } of input.dishes) {
    const value = dish.parse({
      ...row,
      restaurant_id: rid,
      rating: 0,
    })
    run(
      'INSERT INTO dishes(id,rid,body,available) VALUES(?,?,?,?)',
      row.id,
      rid,
      JSON.stringify(value),
      Number(stock > 0),
    )
    run('INSERT INTO inventory VALUES(?,?,?)', row.id, 1, stock)
    run('INSERT INTO catalogue_imported_dishes VALUES(?,?,?)', row.id, id, 1)
  }
  run(
    'INSERT INTO ops_events(rid,uid,action,detail,created) VALUES(?,?,?,?,?)',
    rid,
    uid,
    'catalogue published',
    id,
    Date.now(),
  )
}

function rollBack(id: string, input: Input, uid: number) {
  if (input.source.kind === 'unverified_menu') return
  const rid = input.restaurantId
  if (
    input.restaurant &&
    one(
      `SELECT 1 FROM dishes d LEFT JOIN catalogue_imported_dishes i ON i.did=d.id
      LEFT JOIN catalogue_versions v ON v.id=i.version
      WHERE d.rid=? AND (i.version IS NULL OR (i.version<>? AND v.status<>'rolled_back'))`,
      rid,
      id,
    )
  )
    fail('DEPENDENCY', 'Withdraw dependent menu versions before withdrawing this restaurant.')
  // Receipts and dish IDs are permanent. Withdraw stock instead of deleting historical references.
  for (const { id: did } of input.dishes) {
    run('UPDATE catalogue_imported_dishes SET sellable=0 WHERE did=? AND version=?', did, id)
    run('UPDATE inventory SET enabled=0 WHERE did=?', did)
    syncStock(did)
  }
  if (input.restaurant) {
    run("UPDATE restaurants SET body=json_set(body,'$.is_open',json('false')) WHERE id=?", rid)
    run(
      'INSERT OR REPLACE INTO restaurant_overrides SELECT id,body FROM restaurants WHERE id=?',
      rid,
    )
  }
  run(
    'INSERT INTO ops_events(rid,uid,action,detail,created) VALUES(?,?,?,?,?)',
    rid,
    uid,
    'catalogue withdrawn',
    id,
    Date.now(),
  )
}

const actionInput = z.strictObject({
  action: z.enum(['approve', 'publish', 'rollback']),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  acknowledge: z.literal(true),
})
const statuses = {
  approve: ['draft', 'approved'],
  publish: ['approved', 'published'],
  rollback: ['published', 'rolled_back'],
} as const

export function mountCataloguePublication(app: Express) {
  const base = '/api/catalogue/versions'
  app.use(base, requireOperator)
  app.get(base, (_req, res) =>
    res.json(
      all<Version>(
        'SELECT id,status,fingerprint,created,author FROM catalogue_versions ORDER BY created DESC,rowid DESC LIMIT 30',
      ),
    ),
  )
  app.get(base + '/:id', (req, res) => {
    const version = readVersion(z.uuid().parse(req.params.id))
    const audit = all(
      'SELECT action,actor,created FROM catalogue_version_audit WHERE version=? ORDER BY rowid',
      version.id,
    )
    const snapshots = all(
      'SELECT action,snapshot,captured FROM catalogue_version_snapshots WHERE version=? ORDER BY captured,rowid',
      version.id,
    )
    res.json({ ...version, audit, snapshots })
  })
  app.post(base, (req, res) => {
    const input = versionInput.parse(req.body)
    const uid = res.locals.uid
    const { id } = tx(() =>
      mutationReceipt(uid, 'catalogue:stage', req.get('Idempotency-Key'), input, () => {
        validatePublication(input)
        const id = randomUUID()
        const serialized = JSON.stringify(input)
        run(
          'INSERT INTO catalogue_versions VALUES(?,?,?,?,?,?)',
          id,
          'draft',
          serialized,
          hash(serialized),
          Date.now(),
          uid,
        )
        audit(id, 'staged', uid)
        return { id }
      }),
    )
    res.status(201).json(readVersion(id))
  })
  app.post(base + '/:id/actions', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const command = actionInput.parse(req.body)
    const uid = res.locals.uid
    tx(() =>
      mutationReceipt(
        uid,
        'catalogue:action',
        req.get('Idempotency-Key'),
        { id, ...command },
        () => {
          const version = readVersion(id)
          const [previous, next] = statuses[command.action]
          if (version.status !== previous || command.fingerprint !== version.fingerprint)
            fail(
              'STALE_VERSION',
              'Open and review the current version before approving this action.',
            )
          if (command.action === 'approve') validatePublication(version.inputs)
          if (command.action === 'publish') publish(id, version.inputs, uid)
          if (command.action === 'rollback') rollBack(id, version.inputs, uid)
          run('UPDATE catalogue_versions SET status=? WHERE id=?', next, id)
          audit(id, command.action, uid)
          if (command.action !== 'approve')
            run(
              'INSERT INTO catalogue_version_snapshots VALUES(?,?,?,?)',
              id,
              command.action,
              captureCatalogueInTransaction(),
              Date.now(),
            )

          return { id }
        },
      ),
    )
    if (command.action !== 'approve') {
      void refreshCatalogueIndex().catch(() => log('catalogue_index_refresh_deferred', { id }))
    }
    res.json(readVersion(id))
  })
}

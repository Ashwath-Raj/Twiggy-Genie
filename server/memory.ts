import { recordErasure } from './persistence/erasures.ts'
import { safePreferenceText } from './security/redaction.ts'
import { mutate } from './persistence/mutation-receipts.ts'
import { eraseEpisodes } from './preferences/episodes.ts'
import { clearRecommendationFeedback } from './preferences/recommendation-feedback.ts'
import { z } from 'zod'
import { all, one, run, db, hash, tx, user } from './db.ts'
import type { Item } from './catalogue.ts'
import { fail } from './schema.ts'

const retention = 90 * 86400000
const category = z.enum(['dish', 'restaurant', 'cuisine', 'spice', 'typical', 'price_range'])
type Kind = z.infer<typeof category>
type Receipt = { items: (Item & { quantity: number })[]; total: number }
type Entry = { seq: number; id: string; receipt: Receipt; created: number }
export type Fact = {
  key: string
  kind: Kind
  value: string
  source: 'receipt' | 'user'
  origin?: 'chat' | 'inspector'
  confidence: number
  orderIds: string[]
  updated: number
}
type Revision = { action: string; at: number; detail: string | null }

db.exec(`
CREATE TABLE IF NOT EXISTS memory_orders(seq INTEGER PRIMARY KEY AUTOINCREMENT,uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,oid TEXT UNIQUE REFERENCES orders ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS memory_by_owner ON memory_orders(uid,seq);
CREATE TABLE IF NOT EXISTS memory_facts(uid INTEGER REFERENCES users ON DELETE CASCADE,key TEXT,body TEXT NOT NULL,PRIMARY KEY(uid,key));
CREATE TABLE IF NOT EXISTS memory_cutoffs(uid INTEGER REFERENCES users ON DELETE CASCADE,key TEXT,seq INTEGER,PRIMARY KEY(uid,key));
CREATE TABLE IF NOT EXISTS memory_revisions(id INTEGER PRIMARY KEY,uid INTEGER REFERENCES users ON DELETE CASCADE,key TEXT,action TEXT,at INTEGER,detail TEXT);
CREATE INDEX IF NOT EXISTS memory_revisions_owner ON memory_revisions(uid,id);
CREATE TRIGGER IF NOT EXISTS remember_eligible_order AFTER INSERT ON orders
WHEN COALESCE((SELECT json_extract(profile,'$.memory') FROM users WHERE id=NEW.uid),1)
BEGIN INSERT OR IGNORE INTO memory_orders(uid,oid) VALUES(NEW.uid,NEW.id); END;
`)
if (!one("SELECT 1 FROM meta WHERE key='memory-migrated-v1'"))
  tx(() => {
    run(
      `INSERT OR IGNORE INTO memory_orders(uid,oid) SELECT o.uid,o.id FROM orders o JOIN users u ON o.uid=u.id WHERE COALESCE(json_extract(u.profile,'$.memory'),1) AND o.status NOT IN ('CANCELLED','REJECTED') AND o.created>=? ORDER BY o.created,o.rowid`,
      Date.now() - retention,
    )
    run("INSERT INTO meta VALUES('memory-migrated-v1','1')")
  })
const keyFor = (kind: Kind, value: string) =>
  hash(kind + '|' + (kind === 'price_range' ? '' : value.toLowerCase()))
function revision(uid: number, key: string | null, action: string, detail: string | null = null) {
  run(
    'INSERT INTO memory_revisions(uid,key,action,at,detail) VALUES(?,?,?,?,?)',
    uid,
    key,
    action,
    Date.now(),
    detail,
  )
}
function synchronize(uid: number) {
  const cutoff = Date.now() - retention
  run('DELETE FROM memory_revisions WHERE uid=? AND at<?', uid, cutoff)
  const rows = all<{ seq: number; id: string; created: number; receipt: string }>(
    `SELECT m.seq,o.id,o.created,o.receipt FROM memory_orders m JOIN orders o ON o.id=m.oid WHERE m.uid=? AND o.status NOT IN ('CANCELLED','REJECTED') AND o.created>=? ORDER BY m.seq DESC LIMIT 20`,
    uid,
    cutoff,
  )
  const entries: Entry[] = rows.map((r) => ({ ...r, receipt: JSON.parse(r.receipt) }))
  // Evict source links that fall outside the consented learning window.
  if (entries.length)
    run('DELETE FROM memory_orders WHERE uid=? AND seq<?', uid, entries[entries.length - 1].seq)
  run(
    "DELETE FROM memory_orders WHERE uid=? AND oid IN (SELECT id FROM orders WHERE uid=? AND (created<? OR status IN ('CANCELLED','REJECTED')))",
    uid,
    uid,
    cutoff,
  )
  const blocked = new Map(
    all<{ key: string; seq: number }>('SELECT key,seq FROM memory_cutoffs WHERE uid=?', uid).map(
      (r) => [r.key, r.seq],
    ),
  )
  const stored = new Map(
    all<{ body: string }>('SELECT body FROM memory_facts WHERE uid=?', uid).map((r) => {
      const f: Fact = JSON.parse(r.body)
      return [f.key, f]
    }),
  )
  const gathered = new Map<string, { kind: Kind; value: string; orders: Map<string, number> }>()
  function observe(kind: Kind, value: string, entry: Entry) {
    const key = keyFor(kind, value)
    if (entry.seq <= (blocked.get(key) ?? 0)) return
    const batch = gathered.get(key) ?? { kind, value, orders: new Map() }
    batch.orders.set(entry.id, entry.created)
    gathered.set(key, batch)
  }
  for (const e of entries) {
    for (const d of e.receipt.items) {
      observe('dish', d.name, e)
      observe('restaurant', d.restaurant, e)
      observe('cuisine', d.cuisine, e)
      observe('spice', String(d.spice_level), e)
    }
    observe('typical', String(e.receipt.total), e)
  }
  for (const [key, g] of gathered) {
    const old = stored.get(key)
    if (old?.source === 'user') continue
    const n = g.orders.size
    const fact: Fact = {
      key,
      kind: g.kind,
      value: g.value,
      source: 'receipt',
      confidence: Math.round((100 * n) / (n + 2)) / 100,
      orderIds: [...g.orders.keys()],
      updated: Math.max(...g.orders.values()),
    }
    if (JSON.stringify(old) !== JSON.stringify(fact)) {
      run('INSERT OR REPLACE INTO memory_facts VALUES(?,?,?)', uid, key, JSON.stringify(fact))
      revision(uid, key, old ? 'evidence revised' : 'learned', g.value + ' · ' + n + ' order(s)')
    }
    stored.set(key, fact)
  }
  for (const [key, f] of stored)
    if (f.source === 'receipt' && !gathered.has(key)) {
      run('DELETE FROM memory_facts WHERE uid=? AND key=?', uid, key)
      stored.delete(key)
      revision(uid, null, 'evidence expired')
    }
  const facts = [...stored.values()].sort(
    (a, b) =>
      Number(b.source === 'user') - Number(a.source === 'user') ||
      b.confidence - a.confidence ||
      b.updated - a.updated,
  )
  return { facts, entries, blocked }
}
export function pruneMemory() {
  const cutoff = Date.now() - retention
  run('DELETE FROM memory_revisions WHERE at<?', cutoff)
  const expired = all<{ uid: number }>(
    `
    SELECT DISTINCT m.uid FROM memory_orders m JOIN orders o ON o.id=m.oid
    WHERE o.created<? OR o.status IN ('CANCELLED','REJECTED') ORDER BY m.uid LIMIT 100`,
    cutoff,
  )
  for (const { uid } of expired) tx(() => synchronize(uid))
  run(`DELETE FROM memory_cutoffs WHERE NOT EXISTS(
    SELECT 1 FROM memory_orders m WHERE m.uid=memory_cutoffs.uid AND m.seq<=memory_cutoffs.seq)`)
}

function snapshot(uid: number) {
  const { facts, entries, blocked } = synchronize(uid),
    enabled = user(uid).memory
  const selected = (kind: Kind) => {
    const choices = enabled ? facts.filter((f) => f.kind === kind) : []
    return choices.some((f) => f.source === 'user')
      ? choices.filter((f) => f.source === 'user')
      : choices
  }
  const top = (kind: Kind) =>
    selected(kind)
      .slice(0, 5)
      .map((f) => f.value)
  function average(kind: Kind) {
    const values = selected(kind),
      weight = (f: Fact) => Math.max(f.orderIds.length, 1)
    return values.length
      ? Math.round(
          values.reduce((s, f) => s + Number(f.value) * weight(f), 0) /
            values.reduce((s, f) => s + weight(f), 0),
        )
      : null
  }
  const receipts = enabled
    ? entries
        .filter((e) =>
          e.receipt.items.every(
            (d) =>
              !(['dish', 'restaurant', 'cuisine'] as const).some(
                (k, i) =>
                  e.seq <= (blocked.get(keyFor(k, [d.name, d.restaurant, d.cuisine][i])) ?? 0),
              ),
          ),
        )
        .map((e) => e.receipt)
    : []
  return {
    dishes: top('dish'),
    restaurants: top('restaurant'),
    cuisines: top('cuisine'),
    spice: average('spice'),
    typical: average('typical'),
    priceRange: parsePriceRange(selected('price_range')[0]?.value),
    receipts,
    facts,
    enabled,
    history: all<Revision>(
      'SELECT action,at,detail FROM memory_revisions WHERE uid=? ORDER BY id DESC LIMIT 100',
      uid,
    ),
  }
}
// Commerce may already hold a write transaction. Every snapshot and edit is atomic.
export function memory(uid: number) {
  return db.isTransaction ? snapshot(uid) : tx(() => snapshot(uid))
}
const memoryValue = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine(safePreferenceText, 'Remove contact details and credentials from this request.')
function parsePriceRange(value?: string) {
  const match = value?.match(/^(\d{1,7}) *[-–] *(\d{1,7})$/)
  if (!match) return null
  const min = Number(match[1]),
    max = Number(match[2])
  return min > 0 && max >= min && max <= 1000000 ? { min, max } : null
}
function normalizedValue(kind: Kind, value: string) {
  if (kind === 'price_range') {
    const range = parsePriceRange(value)
    if (!range) fail('VALUE', 'Enter two whole amounts in ascending order, such as 200–350.', 400)
    return range.min + '–' + range.max
  }
  if (kind === 'spice' || kind === 'typical') {
    if (!/^\d+$/.test(value) || Number(value) > (kind === 'spice' ? 5 : 1000000))
      fail('VALUE', 'Enter a valid preference.', 400)
    return String(Number(value))
  }
  const table = kind === 'dish' ? 'dishes' : 'restaurants'
  const field = kind === 'cuisine' ? '$.cuisine' : '$.name'
  const found = one<{ value: string }>(
    'SELECT json_extract(body,?) value FROM ' +
      table +
      ' WHERE LOWER(json_extract(body,?))=LOWER(?) ORDER BY id LIMIT 1',
    field,
    field,
    value,
  )
  if (!found) fail('VALUE', 'Choose a name from the catalogue.', 400)
  return found.value
}
export function preferenceRequest(text: string): { kind: Kind; value: string } | null {
  const price = text.match(
    /^remember (?:that )?my preferred price range is (?:₹|rs\.? *)?(\d{1,7}) *(?:to|[-–]) *(?:₹|rs\.? *)?(\d{1,7})[.!]?$/i,
  )
  if (price) return { kind: 'price_range', value: price[1] + '–' + price[2] }
  const favorite = text.match(
    /^remember (?:that )?my favou?rite (cuisine|dish|restaurant) is ([\p{L}\p{N} .()&'-]{1,80}?)[.!]?$/iu,
  )
  if (favorite)
    return { kind: category.parse(favorite[1].toLowerCase()), value: favorite[2].trim() }
  return null
}
function addMemoryInTx(uid: number, input: unknown, origin: 'chat' | 'inspector') {
  const { kind, value: entered } = z
    .strictObject({ kind: category, value: memoryValue })
    .parse(input)
  if (origin === 'chat' && !user(uid).memory)
    fail(
      'MEMORY_PAUSED',
      'Turn on preference memory in your profile before saving preferences from chat.',
    )
  const value = normalizedValue(kind, entered)
  const key = keyFor(kind, value)
  const facts = memory(uid).facts
  const previous = facts.find((f) => f.key === key)
  if (previous?.source === 'user' && previous.value === value) return previous
  if (previous?.source === 'user') recordErasure(db, uid, 'fact', key)
  if (previous?.source !== 'user' && facts.filter((f) => f.source === 'user').length >= 50)
    fail('LIMIT', 'Remove a saved preference before adding another.')
  const fact: Fact = {
    key,
    kind,
    value,
    source: 'user',
    origin,
    confidence: 1,
    updated: Date.now(),
    orderIds: [],
  }
  run('INSERT OR REPLACE INTO memory_facts VALUES(?,?,?)', uid, key, JSON.stringify(fact))
  revision(
    uid,
    key,
    previous?.source === 'user' ? 'user preference updated' : 'user preference saved',
    previous?.source === 'user' ? previous.value + ' → ' + value : value,
  )
  return fact
}

export function addMemory(uid: number, input: unknown, origin: 'chat' | 'inspector' = 'inspector') {
  return tx(() => addMemoryInTx(uid, input, origin))
}

export function saveMemory(uid: number, input: unknown, requestKey?: string) {
  return mutate(uid, 'memory:add', requestKey, input, () => {
    addMemoryInTx(uid, input, 'inspector')
    return { ok: true }
  })
}
const keySchema = z.string().regex(/^[0-9a-f]{64}$/)
function forget(uid: number, key: string) {
  recordErasure(db, uid, 'fact', key)
  const seq = one<{ m: number }>(
    'SELECT COALESCE(MAX(seq),0) m FROM memory_orders WHERE uid=?',
    uid,
  )!.m
  run('INSERT OR REPLACE INTO memory_cutoffs VALUES(?,?,?)', uid, key, seq)
  run('DELETE FROM memory_facts WHERE uid=? AND key=?', uid, key)
  run('DELETE FROM memory_revisions WHERE uid=? AND key=?', uid, key)
}
export function editMemory(uid: number, key: string, input?: unknown, requestKey?: string) {
  keySchema.parse(key)
  return mutate(
    uid,
    input === undefined ? 'memory:delete' : 'memory:edit',
    requestKey,
    { key, input },
    () => {
      const old = memory(uid).facts.find((f) => f.key === key)
      if (!old) fail('NOT_FOUND', 'Preference not found.', 404)
      if (input === undefined) {
        forget(uid, key)
        revision(uid, null, 'preference deleted')
        return { ok: true }
      }
      const { value: entered } = z.strictObject({ value: memoryValue }).parse(input)
      const kind = old.kind
      const value = normalizedValue(kind, entered)
      const next = keyFor(kind, value)
      if (next !== key) forget(uid, key)
      else recordErasure(db, uid, 'fact', key)
      const fact: Fact = {
        key: next,
        kind,
        value,
        source: 'user',
        origin: 'inspector',
        confidence: 1,
        updated: Date.now(),
        orderIds: [],
      }
      run('INSERT OR REPLACE INTO memory_facts VALUES(?,?,?)', uid, next, JSON.stringify(fact))
      revision(uid, next, 'user correction', value)
      return { ok: true }
    },
  )
}
export function clearMemory(uid: number, requestKey?: string) {
  return mutate(uid, 'memory:clear', requestKey, {}, () => {
    recordErasure(db, uid, 'all')
    for (const table of ['memory_orders', 'memory_revisions', 'memory_facts', 'memory_cutoffs'])
      run('DELETE FROM ' + table + ' WHERE uid=?', uid)
    eraseEpisodes(uid)
    clearRecommendationFeedback(uid)
    revision(uid, null, 'all preference memory deleted')
    return { ok: true }
  })
}

import type { Express } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { all, db, one, run } from './db.ts'
import { fail } from './schema.ts'

const currency = z.enum(['INR', 'USD', 'EUR', 'GBP'])
type Currency = z.infer<typeof currency>
const entry = z
  .strictObject({
    name: z.string().trim().min(1).max(150),
    section: z.string().trim().max(80),
    price: z.number().min(0).max(100000).nullable(),
    currency: currency.nullable(),
  })
  .refine(
    ({ price, currency }) => price !== null || currency === null,
    'Currency requires an extracted price.',
  )
type Entry = z.infer<typeof entry>
export type OCRMenu = ReturnType<typeof parseMenu>

export function parseMenu(
  text: string,
  source: { checksum: string; language: string; confidence: number },
) {
  const entries: (Entry & { line: number; raw: string })[] = []
  const unmatched: { line: number; text: string }[] = []
  let section = ''
  const codes: Record<string, Currency> = {
    '₹': 'INR',
    RS: 'INR',
    'RS.': 'INR',
    INR: 'INR',
    $: 'USD',
    USD: 'USD',
    '€': 'EUR',
    EUR: 'EUR',
    '£': 'GBP',
    GBP: 'GBP',
  }
  for (const [index, raw] of text.split(/\r?\n/u).entries()) {
    const line = raw.trim()
    if (!line) continue
    // Recognize only a separately printed trailing price; do not turn arbitrary numbers in names into prices.
    const pattern =
      /^(.+?)(?:\s+|\.{2,}|[–—]\s*)(₹|Rs\.?|INR|USD|EUR|GBP|\$|€|£)?\s*(\d{1,3}(?:,\d{3})+|\d{1,6})(?:\.(\d{1,2}))?\s*(₹|Rs\.?|INR|USD|EUR|GBP|\$|€|£)?$/iu
    const match = line.match(pattern)
    if (match) {
      const [, name, leading, number, decimal, trailing] = match
      const left = leading && codes[leading.toUpperCase()]
      const right = trailing && codes[trailing.toUpperCase()]
      if (!left || !right || left === right) {
        const amount = Number(number.replaceAll(',', '') + (decimal ? '.' + decimal : ''))
        const candidate = entry.safeParse({
          name: name
            .trim()
            .replace(/\s+[–—-]$/u, '')
            .trim(),
          section,
          price: amount,
          currency: left || right || null,
        })
        if (candidate.success && /\p{L}/u.test(candidate.data.name)) {
          entries.push({ ...candidate.data, line: index + 1, raw })
          continue
        }
      }
    }
    if (line.endsWith(':') && line.length <= 81 && /\p{L}/u.test(line))
      section = line.slice(0, -1).trim()
    else unmatched.push({ line: index + 1, text: line })
  }
  return { source, text, entries, unmatched }
}
db.exec(`
  CREATE TABLE IF NOT EXISTS menu_drafts (
    id TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, created INTEGER NOT NULL,
    original TEXT NOT NULL, review TEXT, reviewed_at INTEGER, revision INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS menu_drafts_owner ON menu_drafts(uid,created);
`)
export function saveMenuDraft(uid: number, menu: OCRMenu) {
  const id = randomUUID()
  run(
    'INSERT INTO menu_drafts(id,uid,created,original) VALUES(?,?,?,?)',
    id,
    uid,
    Date.now(),
    JSON.stringify(menu),
  )
  return id
}
type Draft = {
  id: string
  created: number
  original: string
  review: string | null
  reviewed_at: number | null
  revision: number
}
function draft(uid: number, id: string) {
  const row = one<Draft>(
    'SELECT id,created,original,review,reviewed_at,revision FROM menu_drafts WHERE uid=? AND id=?',
    uid,
    z.uuid().parse(id),
  )
  if (!row) fail('NOT_FOUND', 'Menu draft unavailable.', 404)
  return {
    ...row,
    original: JSON.parse(row.original) as OCRMenu,
    review: row.review ? (JSON.parse(row.review) as Entry[]) : null,
  }
}

export function mountMenuDrafts(app: Express) {
  const route = '/api/discovery/menu-drafts'
  app.get(route, (_, res) =>
    res.json(
      all(
        `SELECT id,created,reviewed_at,json_extract(original,'$.source.language') language
      FROM menu_drafts WHERE uid=? ORDER BY created DESC LIMIT 50`,
        res.locals.uid,
      ),
    ),
  )
  app.get(route + '/:id', (req, res) => res.json(draft(res.locals.uid, String(req.params.id))))
  app.put(route + '/:id', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const { rows, revision } = z
      .strictObject({ rows: z.array(entry).min(1).max(100), revision: z.int().nonnegative() })
      .parse(req.body)
    const uid = res.locals.uid
    draft(uid, id)
    if (
      !run(
        'UPDATE menu_drafts SET review=?,reviewed_at=?,revision=revision+1 WHERE id=? AND uid=? AND revision=?',
        JSON.stringify(rows),
        Date.now(),
        id,
        uid,
        revision,
      ).changes
    )
      fail('STALE_MENU_DRAFT', 'This menu draft changed. Reload it before submitting a review.')
    res.json(draft(uid, id))
  })
  app.delete(route + '/:id', (req, res) => {
    if (
      !run(
        'DELETE FROM menu_drafts WHERE id=? AND uid=?',
        z.uuid().parse(req.params.id),
        res.locals.uid,
      ).changes
    )
      fail('NOT_FOUND', 'Menu draft unavailable.', 404)
    res.json({ ok: true })
  })
}

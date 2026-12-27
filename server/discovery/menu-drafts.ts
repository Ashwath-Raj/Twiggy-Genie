import { safePreferenceText, redactSecretsAndPII } from '../security/redaction.ts'
import { mutationReceipt } from '../persistence/mutation-receipts.ts'
import type { Express } from 'express'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { all, db, one, run, tx } from '../db.ts'
import { layoutPage, menuDigits, type MenuBounds, type MenuPage } from './menu-layout.ts'
import { normalizeTerms } from '../retrieval-ontology.ts'
import { familyName } from '../retrieval-ontology.ts'
import { updateMenuDishInTx } from '../operations.ts'
import { restaurantAccess } from '../roles.ts'
import { did, fail, rid, type Dish } from '../schema.ts'

const currency = z.enum(['INR', 'USD', 'EUR', 'GBP'])
type Currency = z.infer<typeof currency>
const entry = z
  .strictObject({
    name: z.string().trim().min(1).max(150).refine(safePreferenceText),
    section: z.string().trim().max(80).refine(safePreferenceText),
    description: z.string().trim().max(500).refine(safePreferenceText).optional(),
    sourceIndex: z.int().min(0).max(99).optional(),
    price: z.number().min(0).max(100000).nullable(),
    currency: currency.nullable(),
  })
  .refine(
    ({ price, currency }) => price !== null || currency === null,
    'Currency requires an extracted price.',
  )
type Entry = z.infer<typeof entry>
type Region = { page: number; column: number; bounds: MenuBounds; raw: string }
type DocumentEntry = ReturnType<typeof parseMenu>['entries'][number] & {
  regions?: Region[]
  reviewRequired?: boolean
  confidence?: { name: number; price: number; description?: number }
}
export type OCRMenu = Omit<ReturnType<typeof parseMenu>, 'entries' | 'unmatched'> & {
  entries: DocumentEntry[]
  unmatched: (ReturnType<typeof parseMenu>['unmatched'][number] & { region?: Region })[]
  pages?: Omit<MenuPage, 'lines'>[]
  limited?: boolean
}

function printedAmount(value: string, currency: Currency | null) {
  if (/^\d{1,6}(?:\.\d{1,2})?$/.test(value)) return Number(value)
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?$/.test(value)) return Number(value.replaceAll(',', ''))
  if (currency === 'INR' && /^\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d{1,2})?$/.test(value))
    return Number(value.replaceAll(',', ''))
  if (currency === 'EUR' && /^\d{1,6},\d{1,2}$|^\d{1,3}(?:\.\d{3})+,\d{1,2}$/.test(value))
    return Number(value.replaceAll('.', '').replace(',', '.'))
  return NaN
}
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
      /^(.+?)(?:\s+|\.{2,}|[–—]\s*)(₹|Rs\.?|INR|USD|EUR|GBP|\$|€|£)?\s*(\d{1,9}(?:[,.]\d{1,6})*)\s*(₹|Rs\.?|INR|USD|EUR|GBP|\$|€|£)?$/iu
    const match = line.match(pattern)
    if (match) {
      const [, name, leading, number, trailing] = match
      const left = leading && codes[leading.toUpperCase()]
      const right = trailing && codes[trailing.toUpperCase()]
      if ((!left || !right || left === right) && !/\d[\d .,]*\s*[/–—-]\s*$/u.test(name)) {
        const format = left || right || null
        const amount = printedAmount(number, format)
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
export function extractMenu(pages: MenuPage[], source: OCRMenu['source']): OCRMenu {
  const result: OCRMenu = {
    source,
    entries: [],
    unmatched: [],
    text: pages.map((page) => page.text).join('\n\n'),
    pages: pages.map(({ lines, ...page }) => page),
  }
  const accepted = new Map<string, DocumentEntry>()
  for (const page of pages) {
    const sections = new Map<number, string>()
    const rows = layoutPage(page)
    if (!rows.length && page.text.trim())
      result.unmatched.push({ line: 1, text: page.text.slice(0, 500) })
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      const line = i + 1
      const region = {
        page: page.page,
        column: row.column,
        bounds: row.bounds,
        raw: row.text,
      }
      const parsed = parseMenu(menuDigits(row.text), source).entries[0]
      if (!parsed) {
        if (row.text.endsWith(':') && row.text.length <= 81 && /\p{L}/u.test(row.text)) {
          const title = row.text.slice(0, -1).trim()
          if (!row.column) sections.clear()
          sections.set(row.column, title)
        } else {
          result.unmatched.push({ line, text: row.text, region })
        }
        continue
      }
      const description = []
      const descriptionScores: number[] = []
      const regions = [region]
      let previous = row
      for (const next of rows.slice(i + 1)) {
        const rowHeight = previous.bounds.y1 - previous.bounds.y0
        const gap = next.bounds.y0 - previous.bounds.y1
        if (
          next.column !== row.column ||
          gap < 0 ||
          gap > rowHeight * 1.25 ||
          next.bounds.x0 - row.bounds.x0 < page.width * 0.01 ||
          next.block !== row.block ||
          /[\p{Nd}:]$/u.test(next.text) ||
          parseMenu(menuDigits(next.text), source).entries.length
        )
          break
        if (description.join(' ').length + next.text.length > 499) break
        description.push(next.text)
        descriptionScores.push(next.confidence)
        regions.push({ page: page.page, column: next.column, bounds: next.bounds, raw: next.text })
        previous = next
        i++
      }
      const section = sections.get(row.column) ?? sections.get(0) ?? ''
      const entry: DocumentEntry = {
        ...parsed,
        section,
        line,
        raw: row.text,
        regions,
        description: description.length ? description.join(' ') : undefined,
        confidence: {
          name: row.nameConfidence ?? row.confidence,
          price: row.priceConfidence ?? row.confidence,
          description: descriptionScores.length ? Math.min(...descriptionScores) : undefined,
        },
        reviewRequired:
          row.confidence < 80 || !parsed.currency || descriptionScores.some((score) => score < 80),
      }
      const key = JSON.stringify([
        normalizeTerms(section),
        normalizeTerms(entry.name),
        entry.price,
        entry.currency,
        entry.description,
      ])
      const prior = accepted.get(key)
      if (prior?.regions && prior.regions[0].page !== page.page) prior.regions.push(...regions)
      else {
        accepted.set(key, entry)
        result.entries.push(entry)
      }
    }
  }
  result.limited = result.entries.length > 100
  if (result.limited) result.entries.length = 100
  return result
}
db.exec(`
  CREATE TABLE IF NOT EXISTS menu_drafts (
    id TEXT PRIMARY KEY, uid INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, created INTEGER NOT NULL,
    original TEXT NOT NULL, review TEXT, reviewed_at INTEGER, revision INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS menu_drafts_owner ON menu_drafts(uid,created);
  CREATE TABLE IF NOT EXISTS menu_review_publications (
    id TEXT NOT NULL REFERENCES menu_drafts ON DELETE CASCADE, revision INTEGER NOT NULL,
    PRIMARY KEY(id,revision)
  );

`)
export function saveMenuDraft(uid: number, menu: OCRMenu) {
  const id = randomUUID()
  run(
    'INSERT INTO menu_drafts(id,uid,created,original) VALUES(?,?,?,?)',
    id,
    uid,
    Date.now(),
    JSON.stringify(redactSecretsAndPII(menu)),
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
    tx(() =>
      mutationReceipt(
        uid,
        'menu-draft:review',
        req.get('Idempotency-Key'),
        { id, rows, revision },
        () => {
          const current = draft(uid, id)
          const linked = rows.flatMap((row) =>
            row.sourceIndex === undefined ? [] : [row.sourceIndex],
          )
          if (
            linked.some((index) => !current.original.entries[index]) ||
            new Set(linked).size !== linked.length
          )
            fail('MENU_SOURCE', 'Review rows must reference distinct entries from this scan.', 400)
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
            fail(
              'STALE_MENU_DRAFT',
              'This menu draft changed. Reload it before submitting a review.',
            )
          return { id }
        },
      ),
    )
    res.json(draft(uid, id))
  })
  app.post(route + '/:id/publish-prices', (req, res) => {
    const uid = res.locals.uid
    const id = z.uuid().parse(req.params.id)
    const { restaurant, revision, rows } = z
      .strictObject({
        restaurant: rid,
        revision: z.int().min(1),
        approve: z.literal(true),
        rows: z
          .array(z.strictObject({ index: z.int().min(0).max(99), dish: did }))
          .min(1)
          .max(100),
      })
      .parse(req.body)
    restaurantAccess(uid, restaurant)
    const applied = tx(() =>
      mutationReceipt(
        uid,
        'menu-draft:publish',
        req.get('Idempotency-Key'),
        { id, restaurant, revision, rows },
        () => {
          const current = draft(uid, id)
          if (!current.review || current.revision !== revision)
            fail('STALE_MENU_DRAFT', 'Save and review the current transcription before publishing.')
          if (one('SELECT 1 FROM menu_review_publications WHERE id=? AND revision=?', id, revision))
            fail('PUBLISHED', 'This transcription revision has already been published.')
          if (
            new Set(rows.map((row) => row.index)).size !== rows.length ||
            new Set(rows.map((row) => row.dish)).size !== rows.length
          )
            fail('MENU_MAP', 'Select each reviewed row and catalogue dish once.', 400)
          for (const mapping of rows) {
            const review = current.review[mapping.index]
            if (
              !review ||
              review.currency !== 'INR' ||
              review.price === null ||
              !Number.isInteger(review.price) ||
              review.price < 1
            )
              fail('MENU_PRICE', 'Publish only reviewed whole-rupee INR prices.', 400)
            const target = one<{ body: string }>(
              'SELECT body FROM dishes WHERE id=? AND rid=?',
              mapping.dish,
              restaurant,
            )
            if (!target) fail('NOT_FOUND', 'Dish not found.', 404)
            const name = (JSON.parse(target.body) as Dish).name
            if (
              ![name, familyName(name)].some(
                (value) => normalizeTerms(value) === normalizeTerms(review.name),
              )
            )
              fail('MENU_MAP', 'Match each reviewed name to the same dish or dish family.', 400)
            updateMenuDishInTx(
              uid,
              restaurant,
              mapping.dish,
              { price: review.price },
              id + ' revision ' + revision,
            )
          }
          run('INSERT INTO menu_review_publications VALUES(?,?)', id, revision)
          return { ok: true, updated: rows.length }
        },
      ),
    )
    res.json(applied)
  })
  app.delete(route + '/:id', (req, res) => {
    const id = z.uuid().parse(req.params.id)
    const uid = res.locals.uid
    res.json(
      tx(() =>
        mutationReceipt(uid, 'menu-draft:delete', req.get('Idempotency-Key'), { id }, () => {
          if (!run('DELETE FROM menu_drafts WHERE id=? AND uid=?', id, uid).changes)
            fail('NOT_FOUND', 'Menu draft unavailable.', 404)
          return { ok: true }
        }),
      ),
    )
  })
}

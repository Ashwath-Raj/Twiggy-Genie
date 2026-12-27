import { cloud } from './providers/cloud.ts'
import { safePreferenceText } from './security/redaction.ts'
import { z } from 'zod'
import { all, one } from './db.ts'
import { combine, effective } from './policy.ts'
import { declaration } from './declarations.ts'
import { memory, search } from './catalogue.ts'
import { ingredientLink, vocabulary } from './retrieval-ontology.ts'
import { discover, rankDocuments, type SearchDocument } from './retrieval-hybrid.ts'
import { datasetVersion } from './control-runtime.ts'
export const collectionInput = z.strictObject({
  query: z.string().trim().min(1).max(100).refine(safePreferenceText),
  collection: z.enum(['dishes', 'restaurants', 'terms', 'preferences', 'context', 'evaluations']),
})
type Collection = z.infer<typeof collectionInput>['collection']
function documents(uid: number, collection: Collection): SearchDocument[] {
  switch (collection) {
    case 'restaurants':
      return search(uid, {}, 0).restaurants.map((r) => ({
        id: r.id,
        text: r.name + ' · ' + r.cuisine + ' · ' + r.city,
      }))
    case 'terms':
      return Object.entries(vocabulary).map(([id, aliases]) => {
        const known = ingredientLink(id)
        return {
          id,
          text: [
            id,
            ...aliases,
            ...(known ? [known.allergen + ' ingredient term', known.source] : []),
          ].join(', '),
        }
      })
    case 'preferences': {
      const m = memory(uid)
      return m.enabled ? m.facts.map((f) => ({ id: f.key, text: f.kind + ': ' + f.value })) : []
    }
    case 'context': {
      const s = one<{ state: string }>('SELECT state FROM dialogue WHERE uid=?', uid)
      const turns: { input: string; reply: { text: string } }[] = s
        ? (JSON.parse(s.state).turns ?? [])
        : []
      return turns.map((t, i) => ({
        id: 'turn ' + (i + 1),
        text: (t.input + ' · ' + t.reply.text).slice(0, 500),
      }))
    }
    case 'evaluations':
      return all<{ id: number; category: string; failure: string; record: string }>(
        'SELECT id,category,failure,record FROM cases WHERE run=(SELECT id FROM runs ORDER BY started DESC LIMIT 1) ORDER BY id LIMIT 100',
      ).map((r) => {
        const rec = JSON.parse(r.record)
        return {
          id: 'case ' + r.id,
          text: [r.category, r.failure, rec.text ?? rec.input ?? '']
            .filter((v) => typeof v === 'string' && v)
            .join(' · ')
            .slice(0, 500),
        }
      })
    default:
      return []
  }
}
export async function explore(uid: number, collection: Collection, query: string) {
  const started = performance.now()
  const p = effective(uid)
  const limits = collection === 'dishes' ? declaration(query).restrictions : { allergens: [] }
  const applied = combine(p, limits)
  const filters = {
    city: p.city,
    diet: applied.diet ?? p.diet,
    allergens: applied.allergens,
    maxPrice: applied.budget ?? p.budget,
  }
  const base = {
    collection,
    version: datasetVersion(),
    filters,
    index: cloud() ? 'Local text search' : 'PostgreSQL text and pgvector · MiniLM-L6-v2',
  }
  if (collection === 'dishes') {
    if (applied.unresolved)
      return {
        ...base,
        candidates: 0,
        hits: [],
        notice: 'The catalogue cannot verify that restriction.',
        elapsedMs: 0,
      }
    const d = await discover(uid, query, {
      diet: applied.diet,
      exclude_allergens: applied.allergens,
      max_price: applied.budget,
    })
    return {
      ...base,
      index: cloud() ? d.backend : base.index,
      candidates: d.eligibleFamilies,
      diagnostics: d.diagnostics,
      elapsedMs: Math.round(performance.now() - started),
      hits: d.hits.map((r) => ({
        id: r.dish.id,
        text: r.family + ' · ' + r.dish.restaurant,
        ...r.signals,
        score: r.score,
      })),
    }
  }
  const source = documents(uid, collection)
  const results = await rankDocuments(query, source)
  // Preferences, conversation, restaurant eligibility or the selected run may change during inference.
  const current = new Map(documents(uid, collection).map((d) => [d.id, d.text]))
  return {
    ...base,
    candidates: source.length,
    elapsedMs: Math.round(performance.now() - started),
    hits: results.filter((r) => current.get(r.id) === r.text),
  }
}

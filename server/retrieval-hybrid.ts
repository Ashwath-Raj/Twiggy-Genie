import { cloud, similarities, refreshHostedIndex } from './providers/cloud.ts'
import { evidence, ingredientMatch } from './food-knowledge.ts'
import { hash } from './db.ts'
import { search, type Item } from './catalogue.ts'
import {
  catalogueIdentity,
  knownFamilies,
  namedDishFamilies,
  queryTerms,
} from './catalogue-identity.ts'
export { knownFamilies } from './catalogue-identity.ts'
import { combine, effective } from './policy.ts'
import type { Filters } from './schema.ts'
import {
  description,
  familyName,
  normalizeTerms,
  translate,
  transliterationMatch,
} from './retrieval-ontology.ts'
import { encodeTexts } from './retrieval-model.ts'
import { catalogueIndex, foodIndex } from './retrieval-index.ts'

type Signal = {
  lexicalRank: number | null
  semanticRank: number | null
  cosine: number
  fusion: number
  nameMatch: boolean
  phonetic: number
}
type Family = { family: string; score: number; signals: Signal }
export type Hit = Family & { dish: Item; evidence?: { kind: 'reviewed_ingredient' } }

const vectorLiteral = (v: number[]) => JSON.stringify(v)
const documentsFor = (families: string[]) =>
  families.map((family) => ({ family, text: family + '. ' + description(family) }))

export function rebuildCatalogueIndex() {
  if (cloud()) return refreshHostedIndex(documentsFor(knownFamilies()).map((d) => d.text))
  return foodIndex.rebuild(documentsFor(knownFamilies()))
}
export function refreshCatalogueIndex() {
  if (cloud()) return Promise.resolve()
  return foodIndex.ready(documentsFor(knownFamilies()))
}

const stop = new Set(
  'i a an the for or of want some me show could please dish meal something any would like with to find looking is served get my food and'.split(
    ' ',
  ),
)
const tokens = (s: string) =>
  normalizeTerms(s)
    .split(' ')
    .filter((t) => t && !stop.has(t))
const recognisableScript = /[\u0900-\u0d7f]/u
const genericFoodWords = new Set([
  'food',
  'dish',
  'meal',
  'breakfast',
  'lunch',
  'dinner',
  'snack',
  'dessert',
])
function hasIndicFoodAnchor(raw: string, words: string[], names: string[]) {
  if (!recognisableScript.test(raw)) return true
  const content = words.filter((word) => !genericFoodWords.has(word))
  if (!content.length) return false
  const phrase = ' ' + content.join(' ') + ' '
  const dictionaries = names.map((family) => tokens(translate(family)))
  if (
    dictionaries.some((parts) => parts.length > 0 && phrase.includes(' ' + parts.join(' ') + ' '))
  )
    return true
  const accepted = new Set(
    names.flatMap((family) => tokens(queryTerms(family + ' ' + description(family)))),
  )
  return content.every(
    (word) =>
      accepted.has(word) ||
      [...accepted].some(
        (term) => word.length >= 3 && term.length >= 3 && transliterationMatch(word, term) >= 0.58,
      ),
  )
}
const queryCache = new Map<string, number[]>()
async function queryVector(query: string) {
  const key = hash(query)
  const cached = queryCache.get(key)
  if (cached) return cached
  const [embedding] = await encodeTexts([query])
  if (queryCache.size >= 128) queryCache.delete(queryCache.keys().next().value!)
  queryCache.set(key, embedding)
  return embedding
}
type StructuredScope = {
  listings: Item[]
  policy: Pick<
    Filters,
    | 'city'
    | 'diet'
    | 'exclude_allergens'
    | 'max_price'
    | 'min_price'
    | 'max_eta'
    | 'open_only'
    | 'restaurant_id'
    | 'max_prep'
    | 'min_spice'
    | 'max_spice'
  >
}

function scopedListings(uid: number, f: Filters, listings: Item[]): StructuredScope {
  const p = effective(uid)
  const limit = combine(p, {
    diet: f.diet,
    allergens: f.exclude_allergens ?? [],
    budget: f.max_price,
  })
  return {
    listings,
    policy: {
      city: f.city,
      restaurant_id: f.restaurant_id,
      diet: limit.diet,
      exclude_allergens: limit.allergens,
      max_price: limit.budget,
      min_price: f.min_price,
      max_eta: f.max_eta,
      open_only: f.open_only !== false,
      max_prep: f.max_prep,
      min_spice: f.min_spice,
      max_spice: f.max_spice,
    },
  }
}

async function rankFamilyEvidence(raw: string, names: string[], scope?: StructuredScope) {
  const started = performance.now()
  const query = queryTerms(raw)
  const words = tokens(query)
  const lanes = { lexical: 0, semantic: 0, fused: 0 }
  const families = knownFamilies()
  if (!names.length || !words.length || !hasIndicFoodAnchor(raw, words, families))
    return { ranked: [] as Family[], lanes, sqlMs: 0, rankingMs: 0 }
  const known = new Set(families)
  const temporary = names.some((name) => !known.has(name)) ? catalogueIndex() : undefined
  const filter = JSON.stringify(names)
  // Fresh menu rows passed through SQLite policy first. Send a bounded public-field
  // projection into PostgreSQL, where hard facets also scope both ranking lanes.
  const menu = scope?.listings.map((d) => ({
    family: familyName(d.name),
    city: d.city,
    rid: d.restaurant_id,
    price: d.price,
    eta: d.eta,
    available: d.available,
    is_open: d.is_open,
    diet: d.veg_type,
    jain: d.jain_friendly,
    allergens: d.allergens,
    spice: d.spice_level,
    prep: d.prep_minutes,
  }))

  let sqlMs = 0
  const result = await (async () => {
    if (cloud()) {
      const docs = documentsFor(names)
      const scores = await similarities(
        query,
        docs.map((d) => d.text),
      )
      const rows = docs.map(({ family, text }, i) => {
        const terms = new Set(tokens(queryTerms(text)))
        return { family, similarity: scores[i], lexical: words.filter((w) => terms.has(w)).length }
      })
      const lexical = rows
        .filter((r) => r.lexical > 0)
        .sort((a, b) => b.lexical - a.lexical || a.family.localeCompare(b.family))
        .slice(0, 60)
      const ranks = new Map(lexical.map((r, i) => [r.family, i + 1]))
      return {
        rows: rows
          .sort((a, b) => b.similarity - a.similarity || a.family.localeCompare(b.family))
          .map((r, i) => ({
            ...r,
            semanticRank: i < 60 ? i + 1 : null,
            lexicalRank: ranks.get(r.family) ?? null,
          }))
          .filter((r) => r.lexicalRank || r.semanticRank),
      }
    }
    const queryEmbedding = vectorLiteral(await queryVector(query))
    try {
      const pg = temporary
        ? await temporary.ready(documentsFor(names))
        : await foodIndex.ready(documentsFor(families))
      const sqlStarted = performance.now()
      const result = await pg.query<{
        family: string
        similarity: number
        lexicalRank: number | null
        semanticRank: number | null
      }>(
        `
    WITH eligible_families AS MATERIALIZED (
      SELECT DISTINCT l.family
      FROM jsonb_to_recordset($4::jsonb) l(
        family text, city text, rid text, price numeric, eta numeric, available boolean,
        is_open boolean, diet text, jain boolean, allergens text[], spice numeric, prep numeric
      ), jsonb_to_record($5::jsonb) p(
        city text, restaurant_id text, diet text, exclude_allergens text[], min_price numeric,
        max_price numeric, max_eta numeric, open_only boolean, min_spice numeric,
        max_spice numeric, max_prep numeric
      )
      WHERE l.available AND (p.open_only IS NOT TRUE OR l.is_open)
        AND (p.city IS NULL OR l.city = p.city)
        AND (p.restaurant_id IS NULL OR l.rid = p.restaurant_id)
        AND (p.min_price IS NULL OR l.price >= p.min_price)
        AND (p.max_price IS NULL OR l.price <= p.max_price)
        AND (p.max_eta IS NULL OR l.eta <= p.max_eta)
        AND (p.min_spice IS NULL OR l.spice >= p.min_spice)
        AND (p.max_spice IS NULL OR l.spice <= p.max_spice)
        AND (p.max_prep IS NULL OR l.prep <= p.max_prep)
        AND CASE p.diet WHEN 'veg' THEN l.diet = 'veg'
          WHEN 'jain' THEN l.diet = 'veg' AND l.jain
          WHEN 'eggetarian' THEN l.diet IN ('veg','egg')
          ELSE true END
        AND NOT (COALESCE(p.exclude_allergens,'{}'::text[]) &&
          (CASE WHEN l.diet = 'egg' THEN array_append(l.allergens,'egg') ELSE l.allergens END))
    ), scope AS MATERIALIZED (
      SELECT * FROM food_terms WHERE family IN (SELECT jsonb_array_elements_text($2::jsonb))
        AND ($4::jsonb IS NULL OR family IN (SELECT family FROM eligible_families))
    ), semantic AS (
      SELECT family,row_number() OVER (ORDER BY embedding <=> $1::vector,family)::int rank
      FROM scope ORDER BY rank LIMIT 60
    ), q AS (SELECT to_tsquery('english',$3) phrase), lexical AS (
      SELECT family,row_number() OVER (ORDER BY ts_rank_cd(document,phrase) DESC,family)::int rank
      FROM scope,q WHERE document @@ phrase ORDER BY rank LIMIT 60
    ), fused AS (SELECT family FROM semantic UNION SELECT family FROM lexical)
    SELECT s.family,1-(s.embedding <=> $1::vector) similarity,
      lexical.rank AS "lexicalRank", semantic.rank AS "semanticRank"
    FROM fused JOIN scope s USING(family)
    LEFT JOIN semantic USING(family) LEFT JOIN lexical USING(family)`,
        [
          queryEmbedding,
          filter,
          words.join(' | '),
          menu ? JSON.stringify(menu) : null,
          scope ? JSON.stringify(scope.policy) : null,
        ],
      )
      sqlMs = performance.now() - sqlStarted
      return result
    } finally {
      if (temporary) await temporary.close()
    }
  })()
  lanes.lexical = result.rows.filter((r) => r.lexicalRank !== null).length
  lanes.semantic = result.rows.filter((r) => r.semanticRank !== null).length
  lanes.fused = result.rows.length
  const ranked = result.rows
    .map(({ family, similarity, lexicalRank, semanticRank }) => {
      const canonical = normalizeTerms(family)
      const familyTokens = tokens(queryTerms(family))
      const nameParts = new Set([...canonical.split(' '), ...familyTokens])
      const nameMatch = words.every((word) => nameParts.has(word))
      const documentTerms = new Set(tokens(queryTerms(family + ' ' + description(family))))
      const overlap = words.filter((word) => documentTerms.has(word)).length / words.length
      const fullNameMention =
        familyTokens.length > 1 &&
        (' ' + words.join(' ') + ' ').includes(' ' + familyTokens.join(' ') + ' ')
      const fusion =
        (semanticRank ? 1 / (60 + semanticRank) : 0) + (lexicalRank ? 1 / (60 + lexicalRank) : 0)
      const phonetic = /[\u0900-\u0d7f]/u.test(raw) ? transliterationMatch(query, family) : 0
      const score =
        (phonetic > 0.45 ? phonetic * 1.5 : 0) +
        fusion * 18 +
        similarity * 0.75 +
        overlap * 0.65 +
        (fullNameMention ? 0.45 : 0) +
        (nameMatch ? 0.8 : 0) +
        (query === canonical ? 0.6 : 0)
      return {
        family,
        score,
        signals: { lexicalRank, semanticRank, cosine: similarity, fusion, nameMatch, phonetic },
      }
    })
    .filter(
      (r) =>
        r.signals.lexicalRank ||
        r.signals.nameMatch ||
        r.signals.cosine >= 0.29 ||
        r.signals.phonetic >= 0.55,
    )
    .sort((a, b) => b.score - a.score || a.family.localeCompare(b.family))
  return {
    ranked,
    lanes,
    sqlMs: Math.round(sqlMs),
    rankingMs: Math.round(performance.now() - started),
  }
}
export async function rankFamilies(
  raw: string,
  names: string[],
  scope?: StructuredScope,
): Promise<Family[]> {
  return (await rankFamilyEvidence(raw, names, scope)).ranked
}
function candidates(uid: number, filters: Filters) {
  return search(uid, { ...filters, query: undefined }, Number.MAX_SAFE_INTEGER)
}
export async function discover(uid: number, query: string, filters: Filters = {}, limit = 12) {
  const started = performance.now()
  const eligible = candidates(uid, filters)
  const byFamily = new Map<string, Item[]>()
  for (const d of eligible.dishes) {
    const family = familyName(d.name)
    const items = byFamily.get(family) ?? []
    items.push(d)
    byFamily.set(family, items)
  }
  const translated = queryTerms(query)
  const requested = namedDishFamilies(translated)
  const unavailable = requested.size > 0 && ![...requested].some((family) => byFamily.has(family))
  const ranks = unavailable
    ? undefined
    : await rankFamilyEvidence(
        query,
        [...byFamily.keys()],
        scopedListings(uid, filters, eligible.dishes),
      ).catch(() => undefined)
  const ranked = ranks?.ranked ?? []
  const lanes = ranks?.lanes ?? { lexical: 0, semantic: 0, fused: 0 }
  // Models run asynchronously. Re-read the policy and live inventory after inference.
  const now = new Map(candidates(uid, filters).dishes.map((d) => [d.id, d]))
  if (!ranks && !unavailable) {
    const fallback = search(uid, { ...filters, query: queryTerms(query) }, Number.MAX_SAFE_INTEGER)
    const fallbackFamilies = new Set<string>()
    for (const dish of fallback.dishes) {
      const family = familyName(dish.name)
      if (fallbackFamilies.has(family)) continue
      fallbackFamilies.add(family)
      ranked.push({
        family,
        score: 1,
        signals: {
          lexicalRank: null,
          semanticRank: null,
          cosine: 0,
          fusion: 0,
          nameMatch: true,
          phonetic: 0,
        },
      })
    }
  }
  const hits: Hit[] = []
  const exactFamilies = new Set<string>()
  for (const dish of unavailable ? [] : now.values()) {
    if (dish.foodEvidence.state === 'menu_only' || !ingredientMatch(evidence(dish), query)) continue
    const family = familyName(dish.name)
    if (exactFamilies.has(family)) continue
    exactFamilies.add(family)
    hits.push({
      family,
      dish,
      score: 1,
      signals: {
        lexicalRank: null,
        semanticRank: null,
        cosine: 0,
        fusion: 0,
        nameMatch: false,
        phonetic: 0,
      },
      evidence: { kind: 'reviewed_ingredient' },
    })
    if (hits.length === limit) break
  }

  for (const match of ranked) {
    if (hits.length >= limit) break
    if (exactFamilies.has(match.family)) continue
    const dish = byFamily
      .get(match.family)
      ?.map((d) => now.get(d.id))
      .find(Boolean)
    if (dish) hits.push({ ...match, dish })
    if (hits.length >= limit) break
  }
  return {
    hits,
    query,
    translated,
    backend: unavailable
      ? 'catalogue-eligibility'
      : ranks
        ? cloud()
          ? 'cohere-hybrid'
          : 'postgresql-pgvector'
        : 'sqlite-exact-fallback',
    eligibleFamilies: byFamily.size,
    diagnostics: {
      eligibleListings: eligible.dishes.length,
      lexicalFamilies: lanes.lexical,
      semanticFamilies: lanes.semantic,
      fusedFamilies: lanes.fused,
      rerankedFamilies: ranked.length,
      returnedFamilies: hits.length,
      sqlMs: ranks?.sqlMs ?? 0,
      rankingMs: ranks?.rankingMs ?? 0,
      totalMs: Math.round(performance.now() - started),
    },
    excluded: unavailable
      ? ['The requested dish is unavailable under the current city and order filters.']
      : eligible.excluded,
  }
}
export async function hybridSearch(uid: number, f: Filters) {
  if (!f.query?.trim()) return search(uid, f)
  const raw = f.query
  const identity = catalogueIdentity(raw)
  const literal = () => search(uid, f, Number.MAX_SAFE_INTEGER, identity)
  const exact = literal()
  if (identity && !exact.count) return exact
  const options = exact.dishes.length ? exact.dishes : candidates(uid, f).dishes
  let ranked: Family[]
  try {
    ranked = await rankFamilies(
      raw,
      [...new Set(options.map((d) => familyName(d.name)))],
      scopedListings(uid, f, options),
    )
  } catch {
    // Compute a fresh exact result through the same policy filters after any model outage.
    return search(uid, f, f.limit ?? 50, identity)
  }
  const scores = new Map(ranked.map((r) => [r.family, r.score]))
  // Exact dish, restaurant and ID requests preserve their original match set.
  const live = exact.dishes.length ? literal() : candidates(uid, f)
  const matches = live.dishes.filter((d) => exact.dishes.length || scores.has(familyName(d.name)))
  if (!f.sort || f.sort === 'recommended')
    matches.sort(
      (a, b) => (scores.get(familyName(b.name)) ?? 0) - (scores.get(familyName(a.name)) ?? 0),
    )
  const counts = new Map<string, number>()
  for (const d of matches) counts.set(d.restaurant_id, (counts.get(d.restaurant_id) ?? 0) + 1)
  return {
    ...live,
    restaurants: live.restaurants
      .filter((r) => counts.has(r.id))
      .map((r) => ({ ...r, matches: counts.get(r.id)! })),
    dishes: matches.slice(0, f.limit ?? 50),
    count: matches.length,
  }
}
// Short account-scoped documents live only in this request. PostgreSQL evaluates full-text
// and pgvector evidence over parameters; neither the documents nor their vectors are persisted.
export type SearchDocument = { id: string; text: string }
export async function rankDocuments(query: string, documents: SearchDocument[]) {
  if (!documents.length) return []
  if (cloud()) {
    // Account-scoped documents stay on this server and never enter the public embedding cache.
    const words = new Set(tokens(translate(query)))
    return documents
      .map((d) => ({ ...d, lexical: tokens(translate(d.text)).filter((w) => words.has(w)).length }))
      .filter((r) => r.lexical > 0)
      .sort((a, b) => b.lexical - a.lexical || a.id.localeCompare(b.id))
      .slice(0, 12)
      .map((r, i) => ({
        ...r,
        lexicalRank: i + 1,
        semanticRank: null,
        score: r.lexical,
        cosine: 0,
      }))
  }
  const pg = await foodIndex.ready()
  const texts = documents.map((doc) => doc.text.slice(0, 500))
  const encoded: number[][] = []
  for (let i = 0; i < texts.length; i += 16)
    encoded.push(...(await encodeTexts(texts.slice(i, i + 16))))
  const [q] = await encodeTexts([translate(query)])
  const records = documents.map((d, i) => ({ ...d, embedding: vectorLiteral(encoded[i]) }))
  const queryTerms = tokens(translate(query))
  if (!queryTerms.length) return []
  const ranks = await pg.query<{ id: string; text: string; cosine: number; lexical: number }>(
    `
    WITH candidates AS (
      SELECT id,text,embedding::vector embedding FROM jsonb_to_recordset($1::jsonb) AS x(id text,text text,embedding text)
    ), q AS (SELECT to_tsquery('english',$3) phrase)
    SELECT id,text,1-(embedding <=> $2::vector) cosine,
      ts_rank_cd(to_tsvector('english',text),q.phrase) lexical FROM candidates,q`,
    [JSON.stringify(records), vectorLiteral(q), queryTerms.join(' | ')],
  )
  const semantic = [...ranks.rows].sort((a, b) => b.cosine - a.cosine || a.id.localeCompare(b.id))
  const lexical = [...ranks.rows]
    .filter((r) => r.lexical > 0)
    .sort((a, b) => b.lexical - a.lexical || a.id.localeCompare(b.id))
  const lexicalRanks = new Map(lexical.map((r, i) => [r.id, i + 1]))
  return semantic
    .map((r, i) => {
      const lexicalRank = lexicalRanks.get(r.id) ?? null
      const fusion = 1 / (61 + i) + (lexicalRank ? 1 / (60 + lexicalRank) : 0)
      return { ...r, lexicalRank, semanticRank: i + 1, score: fusion * 18 + 0.75 * r.cosine }
    })
    .filter((r) => r.lexicalRank || r.cosine >= 0.29)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
}

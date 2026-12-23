import { PGlite } from '@electric-sql/pglite'
import { vector } from '@electric-sql/pglite-pgvector'
import { all, hash } from './db.ts'
import { search, type Item } from './catalogue.ts'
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

type Signal = {
  lexicalRank: number | null
  semanticRank: number | null
  cosine: number
  fusion: number
  nameMatch: boolean
  phonetic: number
}
type Family = { family: string; score: number; signals: Signal }
export type Hit = Family & { dish: Item }

const vectorLiteral = (v: number[]) => JSON.stringify(v)
async function openIndex() {
  const pg = new PGlite({ extensions: { vector } })
  await pg.exec(`CREATE EXTENSION vector;
    CREATE TABLE food_terms(family text PRIMARY KEY, document tsvector NOT NULL, embedding vector(384) NOT NULL);
    CREATE INDEX food_words ON food_terms USING gin(document);
    CREATE INDEX food_neighbors ON food_terms USING hnsw(embedding vector_cosine_ops);`)
  return pg
}
let catalogIndex: ReturnType<typeof openIndex> | undefined
const indexed = new Set<string>()
let pending = Promise.resolve()
async function index(names: string[]) {
  catalogIndex ??= openIndex().catch((e) => {
    catalogIndex = undefined
    throw e
  })
  const pg = await catalogIndex
  if (names.some((n) => !indexed.has(n))) {
    const update = pending.then(async () => {
      const missing = names.filter((n) => !indexed.has(n))
      for (let i = 0; i < missing.length; i += 16) {
        const batch = missing.slice(i, i + 16)
        const documents = batch.map((n) => n + '. ' + description(n))
        const embeddings = await encodeTexts(documents)
        await pg.transaction(async (transaction) => {
          for (const [j, n] of batch.entries())
            await transaction.query(
              "INSERT INTO food_terms VALUES ($1,to_tsvector('english',$2),$3::vector)",
              [n, documents[j], vectorLiteral(embeddings[j])],
            )
        })
        batch.forEach((n) => indexed.add(n))
      }
    })
    pending = update.catch(() => {})
    await update
  }
  return pg
}

const stop = new Set(
  'i a an the for or of want some me show could please dish meal something any would like with to find looking is served get my food'.split(
    ' ',
  ),
)
const tokens = (s: string) =>
  normalizeTerms(s)
    .split(' ')
    .filter((t) => t && !stop.has(t))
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
  const query = translate(raw)
  const words = tokens(query)
  const lanes = { lexical: 0, semantic: 0, fused: 0 }
  if (!names.length || !words.length)
    return { ranked: [] as Family[], lanes, sqlMs: 0, rankingMs: 0 }
  const pg = await index(names)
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
  const queryEmbedding = vectorLiteral(await queryVector(query))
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
  const sqlMs = performance.now() - sqlStarted
  lanes.lexical = result.rows.filter((r) => r.lexicalRank !== null).length
  lanes.semantic = result.rows.filter((r) => r.semanticRank !== null).length
  lanes.fused = result.rows.length
  const ranked = result.rows
    .map(({ family, similarity, lexicalRank, semanticRank }) => {
      const canonical = normalizeTerms(family)
      const nameMatch = words.every(
        (w) => canonical.split(' ').includes(w) || translate(family).split(' ').includes(w),
      )
      const fusion =
        (semanticRank ? 1 / (60 + semanticRank) : 0) + (lexicalRank ? 1 / (60 + lexicalRank) : 0)
      const phonetic = /[\u0900-\u0d7f]/u.test(raw) ? transliterationMatch(query, family) : 0
      const score =
        (phonetic > 0.45 ? phonetic * 1.5 : 0) +
        fusion * 18 +
        similarity * 0.75 +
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
  const { ranked, lanes, sqlMs, rankingMs } = await rankFamilyEvidence(
    query,
    [...byFamily.keys()],
    scopedListings(uid, filters, eligible.dishes),
  )
  // Models run asynchronously. Re-read the policy and live inventory after inference.
  const now = new Map(candidates(uid, filters).dishes.map((d) => [d.id, d]))
  const hits: Hit[] = []
  for (const match of ranked) {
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
    translated: translate(query),
    backend: 'postgresql-pgvector',
    eligibleFamilies: byFamily.size,
    diagnostics: {
      eligibleListings: eligible.dishes.length,
      lexicalFamilies: lanes.lexical,
      semanticFamilies: lanes.semantic,
      fusedFamilies: lanes.fused,
      rerankedFamilies: ranked.length,
      returnedFamilies: hits.length,
      sqlMs,
      rankingMs,
      totalMs: Math.round(performance.now() - started),
    },
    excluded: eligible.excluded,
  }
}
export async function hybridSearch(uid: number, f: Filters) {
  if (!f.query?.trim()) return search(uid, f)
  const raw = f.query
  const exact = search(uid, f, Number.MAX_SAFE_INTEGER)
  const eligible = candidates(uid, f)
  const options = exact.dishes.length ? exact.dishes : eligible.dishes
  const ranked = await rankFamilies(
    raw,
    [...new Set(options.map((d) => familyName(d.name)))],
    scopedListings(uid, f, options),
  )
  const scores = new Map(ranked.map((r) => [r.family, r.score]))
  // Exact dish, restaurant and ID requests preserve their original match set.
  const live = exact.dishes.length ? search(uid, f, Number.MAX_SAFE_INTEGER) : candidates(uid, f)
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
export function knownFamilies() {
  return [
    ...new Set(
      all<{ name: string }>("SELECT DISTINCT json_extract(body,'$.name') AS name FROM dishes").map(
        (r) => familyName(r.name),
      ),
    ),
  ]
}

// Short account-scoped documents live only in this request. PostgreSQL evaluates full-text
// and pgvector evidence over parameters; neither the documents nor their vectors are persisted.
export type SearchDocument = { id: string; text: string }
export async function rankDocuments(query: string, documents: SearchDocument[]) {
  if (!documents.length) return []
  const pg = await index([])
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

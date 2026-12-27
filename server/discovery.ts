import { safePreferenceText } from './security/redaction.ts'
import { mountMenuDrafts } from './discovery/menu-drafts.ts'
import { graphQuery, queryKnowledgeGraph } from './knowledge-graph.ts'
import { evidence, foodSources, summarizeFood } from './food-knowledge.ts'
import express, { type Express } from 'express'
import { z } from 'zod'
import { discover } from './retrieval-hybrid.ts'
import { imageSearch, menuSearch } from './discovery-media.ts'
import { menuLanguage } from './discovery/discovery-ocr.ts'
import {
  aliasesFor,
  description,
  dietaryDefinitions,
  familyName,
  ingredientLink,
  relatedFamilies,
} from './retrieval-ontology.ts'
import { item, validate, search, memory } from './catalogue.ts'
import { declaration } from './declarations.ts'
import { combine, effective } from './policy.ts'
import { did, fail, filters } from './schema.ts'
import { datasetVersion } from './control-runtime.ts'
import { requireOperator } from './roles.ts'
import { collectionInput, explore } from './discovery-explorer.ts'

const input = z.strictObject({
  query: z.string().trim().min(1).max(100).refine(safePreferenceText),
  limit: z.int().min(1).max(100).optional(),
  filters: filters.omit({ query: true, limit: true, open_only: true, city: true }).optional(),
})
export function foodGraph(uid: number, id: string) {
  const profile = effective(uid)
  const d = item(id, profile)
  validate(d, profile)
  if (d.price > profile.budget) fail('BUDGET', 'Outside your budget.')
  const family = familyName(d.name)
  const edges: {
    from: string
    relation: string
    to: string
    source: string
    sourceUrl?: string
    provenance?: {
      issuer: string
      published: string
      retrieved: string
      confidence: string
      version: string
      kind: string
    }
  }[] = []
  const edge = (from: string, relation: string, to: string, source: string, sourceUrl?: string) =>
    edges.push({ from, relation, to, source, sourceUrl })
  edge(d.restaurant, 'SERVES', d.name, d.restaurant_id)
  edge(d.restaurant, 'BELONGS_TO', d.cuisine, d.restaurant_id)
  edge(d.name, 'DISH_FAMILY', family, d.id)
  edge(d.name, 'DIET_CLASS', d.veg_type, d.id)
  for (const a of d.allergens) edge(d.name, 'DECLARES_ALLERGEN', a, d.id)
  const food = evidence(d)
  if (food.state === 'reviewed') {
    const sources = new Map(foodSources(food).map((source) => [source.id, source]))
    const sourced = (from: string, relation: string, to: string, sourceId: string) => {
      const record = sources.get(sourceId)!
      edges.push({
        from,
        relation,
        to,
        source: record.title,
        sourceUrl: record.url ?? undefined,
        provenance: {
          issuer: record.issuer,
          published: record.published,
          retrieved: record.retrieved,
          confidence: record.confidence,
          version: food.revision.version,
          kind: food.revision.kind,
        },
      })
    }
    for (const ingredient of food.ingredients)
      sourced(d.name, 'CONTAINS', ingredient.name, food.revision.source)
    for (const record of food.assessments.filter((a) => a.state === 'present')) {
      const ingredient = food.ingredients.find((i) => i.id === record.ingredient)!
      sourced(ingredient.name, 'INGREDIENT_DECLARES_ALLERGEN', record.allergen, record.source)
    }
    for (const record of food.declared)
      sourced(d.name, 'RECIPE_DECLARES_ALLERGEN', record.allergen, record.source)
    for (const record of food.crossContact)
      sourced(d.name, 'CROSS_CONTACT_' + record.state.toUpperCase(), record.allergen, record.source)
    for (const n of food.nutrition)
      sourced(
        d.name,
        'NUTRITION',
        n.nutrient + ': ' + n.value + ' ' + n.unit + ' per ' + n.serving + ' ' + n.servingUnit,
        n.source,
      )
  }
  const aliases = aliasesFor(family + ' ' + description(family))
  for (const { term, aliases: words } of aliases) {
    edge(family, 'RELATED_TERM', term, 'curated retrieval vocabulary')
    for (const a of words) edge(a, 'ALIAS_OF', term, 'curated retrieval vocabulary')
    const known = ingredientLink(term)
    if (known) edge(term, 'INGREDIENT_ALLERGEN_CLASS', known.allergen, known.source, known.url)
  }
  const m = memory(uid)
  if (m.dishes.includes(d.name)) edge('You', 'PREFERS', d.name, 'current account memory')
  if (m.enabled) {
    const fact = m.facts.find((f) => f.kind === 'dish' && f.value === d.name)
    for (const order of fact?.orderIds ?? []) edge('You', 'ORDERED', d.name, order)
  }
  const peers = search(uid, {}, Number.MAX_SAFE_INTEGER).dishes
  const families = [...new Set(peers.map((x) => familyName(x.name)))]
  for (const n of relatedFamilies(family, families))
    edge(family, 'SIMILAR_TO', n, 'overlap in curated dish-family descriptions')
  const cuisineFamilies = [
    ...new Set(
      peers
        .filter((x) => x.cuisine === d.cuisine && familyName(x.name) !== family)
        .map((x) => familyName(x.name)),
    ),
  ]
  for (const n of cuisineFamilies.slice(0, 3)) edge(family, 'SHARES_CUISINE', n, d.cuisine)
  return {
    family,
    edges,
    dietaryDefinitions,
    ingredientEvidence:
      food.state === 'menu_only'
        ? 'Recipe ingredients are unavailable. Terminology links are general, and dish allergen declarations come from the menu record.'
        : summarizeFood(food).notice,
  }
}
export function mountDiscovery(app: Express) {
  mountMenuDrafts(app)
  app.post('/api/discovery/graph', (req, res) =>
    res.json(queryKnowledgeGraph(res.locals.uid, graphQuery.parse(req.body))),
  )
  app.post('/api/discovery/explore', requireOperator, async (req, res) => {
    const { query, collection } = collectionInput.parse(req.body)
    res.json(await explore(res.locals.uid, collection, query))
  })
  app.post('/api/discovery/search', async (req, res) => {
    const q = input.parse(req.body)
    const declared = declaration(q.query).restrictions
    if (declared.unresolved)
      return res.json({
        query: q.query,
        hits: [],
        excluded: ['The catalogue cannot verify that restriction.'],
        backend: 'policy',
        eligibleFamilies: 0,
      })
    const limits = combine(declared, {
      allergens: q.filters?.exclude_allergens ?? [],
      diet: q.filters?.diet,
      budget: q.filters?.max_price,
    })
    const safeFilters = {
      ...q.filters,
      diet: limits.diet,
      exclude_allergens: limits.allergens,
      max_price: limits.budget,
    }
    const result = await discover(res.locals.uid, q.query, safeFilters, q.limit)
    const p = effective(res.locals.uid)
    res.json({
      ...result,
      version: datasetVersion(),
      filters: {
        ...safeFilters,
        city: p.city,
        diet: combine(p, limits).diet,
        exclude_allergens: combine(p, limits).allergens,
        max_price: Math.min(p.budget, limits.budget ?? Infinity),
        open_only: true,
      },
    })
  })
  app.get('/api/discovery/graph/:id', (req, res) =>
    res.json(foodGraph(res.locals.uid, did.parse(req.params.id))),
  )
  app.post(
    '/api/discovery/menu/document',
    express.raw({ type: 'multipart/form-data', limit: '12mb' }),
    async (req, res) => {
      const language = menuLanguage.default('eng').parse(req.query.language)
      const save = z.enum(['0', '1']).optional().parse(req.query.save) === '1'
      res.json(
        await menuSearch(
          res.locals.uid,
          req.body,
          req.get('Content-Type'),
          language,
          save,
          req.get('Idempotency-Key'),
        ),
      )
    },
  )
  app.post(
    '/api/discovery/image/:mode',
    express.raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: '4mb' }),
    async (req, res) => {
      const mode = z.enum(['menu', 'photo']).parse(req.params.mode)
      if (!Buffer.isBuffer(req.body)) fail('IMAGE', 'Upload PNG, JPEG or WebP image bytes.', 415)
      const language = menuLanguage.default('eng').parse(req.query.language)
      const save = z.enum(['0', '1']).optional().parse(req.query.save) === '1'
      res.json(
        await imageSearch(
          res.locals.uid,
          mode,
          req.body,
          language,
          save,
          req.get('Idempotency-Key'),
        ),
      )
    },
  )
}

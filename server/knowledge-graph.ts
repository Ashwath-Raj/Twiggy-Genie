import { safePreferenceText } from './security/redaction.ts'
import { z } from 'zod'
import { search, type Item } from './catalogue.ts'
import { history } from './commerce.ts'
import { hash, tx } from './db.ts'
import { evidence, foodSources, normalizeFoodTerm } from './food-knowledge.ts'
import { memory } from './memory.ts'
import { declaration } from './declarations.ts'
import { fail } from './schema.ts'
import {
  aliasesFor,
  description,
  familyName,
  ingredientLink,
  relatedFamilies,
} from './retrieval-ontology.ts'

type Kind =
  | 'account'
  | 'restaurant'
  | 'dish'
  | 'ingredient'
  | 'cuisine'
  | 'order'
  | 'preference'
  | 'family'
  | 'term'
  | 'allergen'
type Node = { id: string; kind: Kind; label: string; catalogueId?: string }
type Source = {
  label: string
  origin: 'catalogue' | 'recipe' | 'vocabulary' | 'account'
  url?: string
  issuer?: string
  version?: string
  synthetic?: boolean
  published?: string
  retrieved?: string
  confidence?: string
}
type Edge = { id: string; from: string; relation: string; to: string; source: Source }
const nodeId = (kind: Kind, key: string) =>
  kind +
  ':' +
  (['dish', 'restaurant', 'order', 'ingredient', 'account'].includes(kind)
    ? key
    : hash(key).slice(0, 24))
const catalogue = (label: string): Source => ({ origin: 'catalogue', label })
const vocabulary: Source = { origin: 'vocabulary', label: 'Curated dish-family terminology' }
const account: Source = { origin: 'account', label: 'Your account records' }
const personalRoot = nodeId('account', 'self')

export const graphQuery = z
  .strictObject({
    root: z.string().min(3).max(96).optional(),
    query: z.string().trim().min(1).max(100).refine(safePreferenceText).optional(),
    depth: z.int().min(1).max(3).default(2),
    personal: z.boolean().default(false),
  })
  .refine(
    ({ root, query, personal }) => !!root !== !!query || (!root && !query && personal),
    'Choose a node, a search term, or your graph.',
  )

function reviewedIngredients(dish: Item) {
  if (!dish.foodEvidence || !['reviewed', 'synthetic'].includes(dish.foodEvidence.state)) return []
  const knowledge = evidence(dish)
  return knowledge.state === 'reviewed' ? knowledge.ingredients : []
}

/** A traced dish → ingredient ← dish match, scoped by the caller's eligible listing set. */
export function ingredientNeighbours(reference: Item, eligible: Item[]) {
  const ingredients = new Set(reviewedIngredients(reference).map((row) => row.id))
  const links = new Map<string, string[]>()
  if (!ingredients.size) return links
  for (const dish of eligible) {
    if (dish.id === reference.id) continue
    const shared = reviewedIngredients(dish)
      .filter((row) => ingredients.has(row.id))
      .map((row) => row.name)
    if (shared.length) links.set(dish.id, shared)
  }
  return links
}

export function queryKnowledgeGraph(uid: number, input: z.output<typeof graphQuery>) {
  return tx(() => {
    const restrictions = input.query ? declaration(input.query).restrictions : undefined
    const listings = restrictions?.unresolved
      ? []
      : search(
          uid,
          {
            diet: restrictions?.diet,
            exclude_allergens: restrictions?.allergens,
            max_price: restrictions?.budget,
          },
          Number.MAX_SAFE_INTEGER,
        ).dishes
    const nodes = new Map<string, Node>()
    const edges = new Map<string, Edge>()
    const adjacency = new Map<string, Edge[]>()
    const dishes = new Map(listings.map((dish) => [dish.id, dish]))
    const termsByIngredient = new Map<string, Set<string>>()
    const add = (kind: Kind, key: string, label: string, catalogueId?: string) => {
      const id = nodeId(kind, key)
      if (!nodes.has(id)) nodes.set(id, { id, kind, label, catalogueId })
      return id
    }
    function link(from: string, relation: string, to: string, source: Source) {
      const id = hash(
        JSON.stringify([from, relation, to, source.origin, source.label, source.version]),
      ).slice(0, 32)
      if (edges.has(id)) return
      const edge = { id, from, relation, to, source }
      edges.set(id, edge)
      for (const key of [from, to]) {
        const links = adjacency.get(key) ?? []
        links.push(edge)
        adjacency.set(key, links)
      }
    }
    const familyNames = [...new Set(listings.map((dish) => familyName(dish.name)))]
    for (const dish of listings) {
      const restaurant = add('restaurant', dish.restaurant_id, dish.restaurant, dish.restaurant_id)
      const id = add('dish', dish.id, dish.name, dish.id)
      const cuisine = add('cuisine', dish.cuisine, dish.cuisine)
      const family = familyName(dish.name)
      link(restaurant, 'SERVES', id, catalogue(dish.restaurant_id))
      link(restaurant, 'BELONGS_TO', cuisine, catalogue(dish.restaurant_id))
      link(id, 'DISH_FAMILY', add('family', family, family), catalogue(dish.id))
      for (const allergen of dish.allergens)
        link(id, 'DECLARES_ALLERGEN', add('allergen', allergen, allergen), catalogue(dish.id))
      if (!['reviewed', 'synthetic'].includes(dish.foodEvidence.state)) continue
      const food = evidence(dish)
      if (food.state !== 'reviewed') continue
      const sources = new Map(foodSources(food).map((source) => [source.id, source]))
      const provenance = (id: string): Source => {
        const source = sources.get(id)!
        return {
          origin: 'recipe',
          label: source.title,
          url: source.url ?? undefined,
          issuer: source.issuer,
          version: food.revision.version,
          synthetic: food.revision.kind === 'synthetic',
          published: source.published,
          retrieved: source.retrieved,
          confidence: source.confidence,
        }
      }
      for (const ingredient of food.ingredients) {
        const ingredientId = add('ingredient', ingredient.id, ingredient.name)
        link(id, 'CONTAINS', ingredientId, provenance(food.revision.source))
        const names = termsByIngredient.get(ingredientId) ?? new Set()
        for (const alias of ingredient.aliases) {
          names.add(normalizeFoodTerm(alias))
          if (normalizeFoodTerm(ingredient.name) !== normalizeFoodTerm(alias))
            link(
              add('term', normalizeFoodTerm(alias), alias),
              'ALIAS_OF',
              ingredientId,
              provenance(ingredient.source),
            )
        }
        termsByIngredient.set(ingredientId, names)
      }
      for (const a of food.assessments.filter((a) => a.state === 'present'))
        link(
          nodeId('ingredient', a.ingredient),
          'INGREDIENT_DECLARES_ALLERGEN',
          add('allergen', a.allergen, a.allergen),
          provenance(a.source),
        )
      for (const a of food.declared)
        link(
          id,
          'RECIPE_DECLARES_ALLERGEN',
          add('allergen', a.allergen, a.allergen),
          provenance(a.source),
        )
      for (const a of food.crossContact)
        link(
          id,
          'CROSS_CONTACT_' + a.state.toUpperCase(),
          add('allergen', a.allergen, a.allergen),
          provenance(a.source),
        )
    }
    for (const family of familyNames) {
      const id = nodeId('family', family)
      for (const other of relatedFamilies(family, familyNames))
        link(id, 'SIMILAR_TO', nodeId('family', other), vocabulary)
      for (const { term, aliases } of aliasesFor(family + ' ' + description(family))) {
        const canonical = add('term', term, term)
        link(id, 'RELATED_TERM', canonical, vocabulary)
        for (const alias of aliases)
          link(add('term', normalizeFoodTerm(alias), alias), 'ALIAS_OF', canonical, vocabulary)
        const known = ingredientLink(term)
        if (known)
          link(
            canonical,
            'INGREDIENT_ALLERGEN_CLASS',
            add('allergen', known.allergen, known.allergen),
            { origin: 'vocabulary', label: known.source, url: known.url },
          )
      }
    }

    if (input.personal) {
      const me = add('account', 'self', 'Your account')
      for (const receipt of history(uid).slice(0, 25)) {
        const order = add(
          'order',
          receipt.order_id,
          'Simulated order · ' + receipt.status,
          receipt.order_id,
        )
        link(me, 'ORDERED', order, account)
        for (const line of receipt.items)
          if (dishes.has(line.id)) link(order, 'ORDERED_DISH', nodeId('dish', line.id), account)
      }
      const saved = memory(uid)
      if (saved.enabled)
        for (const fact of saved.facts) {
          const preference = add(
            'preference',
            fact.key,
            fact.kind.replaceAll('_', ' ') + ' · ' + fact.value,
          )
          link(me, 'PREFERS', preference, {
            ...account,
            label: fact.source === 'receipt' ? 'Retained receipt preference' : 'Saved preference',
          })
          const kind =
            fact.kind === 'dish'
              ? 'dish'
              : fact.kind === 'restaurant'
                ? 'restaurant'
                : fact.kind === 'cuisine'
                  ? 'cuisine'
                  : undefined
          for (const node of nodes.values())
            if (node.kind === kind && node.label === fact.value)
              link(preference, 'REFERS_TO', node.id, account)
        }
    }

    const query = input.query && normalizeFoodTerm(input.query)
    const roots = input.root
      ? [nodes.get(input.root)]
      : query
        ? [...nodes.values()]
            .filter(
              (node) =>
                !['account', 'order', 'preference'].includes(node.kind) &&
                (normalizeFoodTerm(node.label) === query ||
                  normalizeFoodTerm(node.catalogueId ?? '') === query ||
                  termsByIngredient.get(node.id)?.has(query)),
            )
            .sort((a, b) => Number(b.kind === 'ingredient') - Number(a.kind === 'ingredient'))
            .slice(0, 8)
        : [nodes.get(personalRoot)]
    if (input.root && !roots[0]) fail('NOT_FOUND', 'Graph node is unavailable.', 404)
    const distance = new Map<string, number>()
    const selected = new Map<string, Edge>()
    let frontier = roots.flatMap((node) => (node ? [node.id] : []))
    let truncated = false
    frontier.forEach((id) => distance.set(id, 0))
    for (let depth = 1; depth <= input.depth && frontier.length; depth++) {
      const next: string[] = []
      for (const id of frontier) {
        const neighbours = adjacency.get(id) ?? []
        if (neighbours.length > 12) truncated = true
        for (const edge of neighbours.slice(0, 12)) {
          const target = edge.from === id ? edge.to : edge.from
          if (!distance.has(target)) {
            if (distance.size >= 60) {
              truncated = true
              continue
            }
            distance.set(target, depth)
            next.push(target)
          }
          selected.set(edge.id, edge)
        }
      }
      frontier = next
    }
    const result = [...distance.entries()].map(([id, hops]) => ({ ...nodes.get(id)!, hops }))
    const matches = result
      .flatMap((node) =>
        node.kind === 'dish' && node.catalogueId ? [dishes.get(node.catalogueId)!] : [],
      )
      .slice(0, 12)
    return {
      roots: roots.flatMap((node) => (node ? [node.id] : [])),
      nodes: result,
      edges: [...selected.values()],
      matches,
      truncated,
    }
  })
}
